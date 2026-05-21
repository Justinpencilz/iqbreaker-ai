import 'dotenv/config';
import { CONFIG } from './config.js';
import { createSdk, getCandles, resolveActive } from './sdk.js';
import { analyze } from './analysis.js';
import {
  initTelegram, sendSignal, sendResult, sendSummary, sendLog,
  type TradeSession, type LevelResult,
} from './telegram.js';

let running = true;
process.on('SIGINT', () => { running = false; });
process.on('SIGTERM', () => { running = false; });

// ---- Helpers ----

function sleep(ms: number): Promise<void> {
  return new Promise(r => setTimeout(r, ms));
}

function msUntil(d: Date): number {
  return Math.max(0, d.getTime() - Date.now());
}

function addMinutes(d: Date, m: number): Date {
  return new Date(d.getTime() + m * 60_000);
}

// ---- Scan all pairs, return highest-confidence signal ----

async function scanBestSignal(): Promise<TradeSession | null> {
  let sdk;
  try {
    sdk = await createSdk();
  } catch (err) {
    console.error('[scan] SDK connect failed:', err);
    return null;
  }

  try {
    let best: { session: TradeSession; confidence: number } | null = null;

    for (const pair of CONFIG.watchedPairs) {
      const active = await resolveActive(sdk, pair);
      if (!active) {
        console.warn(`[scan] Unknown pair: ${pair}`);
        continue;
      }

      const candles = await getCandles(sdk, active.id, CONFIG.candleTimeframeSec, CONFIG.candleCount);
      if (candles.length < 30) continue;

      const result = analyze(candles);
      if (!result || result.confidence < CONFIG.minConfidence) {
        console.log(`[scan] ${pair}: no signal (${result ? result.confidence + '%' : 'null'})`);
        continue;
      }

      console.log(`[scan] ${pair}: ${result.direction} @ ${result.confidence}%`);

      if (!best || result.confidence > best.confidence) {
        const now = new Date();
        const entryTime = addMinutes(now, CONFIG.prepMinutes);
        const expMin = CONFIG.expirySec / 60;
        // Two martingale fire times shown in the signal:
        //   martingaleTimes[0] = entry + 5min  (Martingale 1 entry, also initial trade expiry)
        //   martingaleTimes[1] = entry + 10min (Martingale 2 entry, also Martingale 1 expiry)
        const martingaleTimes: [Date, Date] = [
          addMinutes(entryTime, expMin),
          addMinutes(entryTime, 2 * expMin),
        ];
        best = {
          confidence: result.confidence,
          session: { pair, direction: result.direction, confidence: result.confidence, entryTime, martingaleTimes },
        };
      }
    }

    if (best) {
      console.log(`[scan] Best: ${best.session.pair} ${best.session.direction} @ ${best.session.confidence}%`);
    } else {
      console.log('[scan] No signals this window');
    }

    return best?.session ?? null;
  } finally {
    if (sdk) await sdk.shutdown();
  }
}

// ---- Fetch latest price (close of most recent 1-min candle) ----

async function fetchPrice(pair: string): Promise<number | null> {
  let sdk;
  try {
    sdk = await createSdk();
  } catch {
    return null;
  }

  try {
    const active = await resolveActive(sdk, pair);
    if (!active) return null;
    const candles = await getCandles(sdk, active.id, 60, 2);
    if (candles.length === 0) return null;
    return candles[candles.length - 1].close;
  } catch {
    return null;
  } finally {
    if (sdk) await sdk.shutdown();
  }
}

// ---- Monitor one level: capture entry price, wait, compare exit ----

async function monitorLevel(
  pair: string,
  direction: 'call' | 'put',
  entryTime: Date,
  expiryTime: Date,
): Promise<'WIN' | 'LOSS' | 'ERROR'> {
  await sleep(msUntil(entryTime));

  const entryPrice = await fetchPrice(pair);
  if (entryPrice === null) {
    console.error(`[${pair}] Failed to fetch entry price`);
    return 'ERROR';
  }
  console.log(`[${pair}] Entry price: ${entryPrice}`);

  await sleep(msUntil(expiryTime));

  const exitPrice = await fetchPrice(pair);
  if (exitPrice === null) {
    console.error(`[${pair}] Failed to fetch exit price`);
    return 'ERROR';
  }

  const won = direction === 'call' ? exitPrice > entryPrice : exitPrice < entryPrice;
  console.log(`[${pair}] Exit price: ${exitPrice} → ${won ? 'WIN' : 'LOSS'}`);
  return won ? 'WIN' : 'LOSS';
}

// ---- Monitor a full session: initial trade + up to 2 martingale levels ----
//
// Timing (all explicit, no index arithmetic):
//   Initial trade:  entry = session.entryTime,          expiry = martingaleTimes[0]
//   Martingale 1:   entry = martingaleTimes[0],          expiry = martingaleTimes[1]
//   Martingale 2:   entry = martingaleTimes[1],          expiry = martingaleTimes[1] + expirySec

async function runMonitorSession(session: TradeSession): Promise<void> {
  const { pair, direction } = session;
  const mart2Expiry = addMinutes(session.martingaleTimes[1], CONFIG.expirySec / 60);

  const levels: { name: string; entryTime: Date; expiryTime: Date }[] = [
    { name: 'initial trade', entryTime: session.entryTime,            expiryTime: session.martingaleTimes[0] },
    { name: 'martingale 1',  entryTime: session.martingaleTimes[0],   expiryTime: session.martingaleTimes[1] },
    { name: 'martingale 2',  entryTime: session.martingaleTimes[1],   expiryTime: mart2Expiry },
  ];

  const results: LevelResult[] = [];

  for (const lvl of levels) {
    if (!running) break;

    const status = await monitorLevel(pair, direction, lvl.entryTime, lvl.expiryTime);
    results.push({ name: lvl.name, status });

    await sendResult(pair, lvl.name, status, direction.toUpperCase());
    console.log(`[${pair}] ${lvl.name}: ${status}`);

    if (status !== 'LOSS') break;
  }

  await sendSummary(pair, direction.toUpperCase(), results);

  const wins = results.filter(r => r.status === 'WIN').length;
  const losses = results.filter(r => r.status === 'LOSS').length;
  console.log(`[${pair}] Session done — ${wins}W / ${losses}L`);
}

// ---- Main gate loop ----
//
// Every gateWindowMs: scan all 5 pairs → pick highest confidence → send signal.
// Monitoring runs fire-and-forget so the gate resets without waiting.

async function main(): Promise<void> {
  if (!CONFIG.ssid || !CONFIG.botToken || !CONFIG.channelId) {
    console.error('FATAL: Missing IQ_SSID, BOT_TOKEN, or CHANNEL_ID in .env');
    process.exit(1);
  }

  initTelegram();
  await sendLog('🟢 VELTRIX v3.1 started');

  console.log('🚀 VELTRIX v3.1 — signal-only monitoring');
  console.log(`   Pairs (${CONFIG.watchedPairs.length}): ${CONFIG.watchedPairs.join(', ')}`);
  console.log(`   Gate: ${CONFIG.gateWindowMs / 60000}min | Min confidence: ${CONFIG.minConfidence}%`);
  console.log(`   Prep: ${CONFIG.prepMinutes}min | Expiry: ${CONFIG.expirySec / 60}min`);

  while (running) {
    const windowStart = Date.now();

    const signal = await scanBestSignal();

    if (signal) {
      const sent = await sendSignal(signal);
      if (sent) {
        runMonitorSession(signal).catch(err =>
          console.error(`[${signal.pair}] Monitor error:`, err)
        );
      }
    }

    if (running) {
      const elapsed = Date.now() - windowStart;
      const remaining = Math.max(0, CONFIG.gateWindowMs - elapsed);
      console.log(`[gate] Next scan in ${Math.round(remaining / 1000)}s`);
      await sleep(remaining);
    }
  }

  await sendLog('🔴 VELTRIX stopped');
  console.log('VELTRIX stopped gracefully');
}

main().catch(err => {
  console.error('FATAL:', err);
  process.exit(1);
});
