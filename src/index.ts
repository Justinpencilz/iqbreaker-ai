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
        const levelTimes = [
          addMinutes(entryTime, expMin),
          addMinutes(entryTime, 2 * expMin),
          addMinutes(entryTime, 3 * expMin),
        ];
        best = {
          confidence: result.confidence,
          session: {
            pair,
            direction: result.direction,
            confidence: result.confidence,
            entryTime,
            levelTimes,
          },
        };
      }
    }

    if (best) {
      console.log(`[scan] Best signal: ${best.session.pair} ${best.session.direction} @ ${best.session.confidence}%`);
    } else {
      console.log('[scan] No signals this window');
    }

    return best?.session ?? null;
  } finally {
    if (sdk) await sdk.shutdown();
  }
}

// ---- Fetch latest price for a pair (close of most recent complete candle) ----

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

// ---- Monitor one level: entry price at entryTime, exit price at expiryTime ----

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

// ---- Monitor a full session: up to 3 levels ----
//
// Each level uses the previous level's expiry time as its own entry time:
//   L1: entry = session.entryTime,   expiry = levelTimes[0]
//   L2: entry = levelTimes[0],       expiry = levelTimes[1]   (only if L1 lost)
//   L3: entry = levelTimes[1],       expiry = levelTimes[2]   (only if L2 lost)

async function runMonitorSession(session: TradeSession): Promise<void> {
  const { pair, direction } = session;
  const results: LevelResult[] = [];

  const levels = [
    { level: 1, entryTime: session.entryTime,     expiryTime: session.levelTimes[0] },
    { level: 2, entryTime: session.levelTimes[0], expiryTime: session.levelTimes[1] },
    { level: 3, entryTime: session.levelTimes[1], expiryTime: session.levelTimes[2] },
  ];

  for (const lvl of levels) {
    if (!running) break;

    const status = await monitorLevel(pair, direction, lvl.entryTime, lvl.expiryTime);
    results.push({ level: lvl.level, status });

    await sendResult(pair, lvl.level, status, direction.toUpperCase());
    console.log(`[${pair}] L${lvl.level}: ${status}`);

    if (status !== 'LOSS') break;
  }

  await sendSummary(pair, direction.toUpperCase(), results);

  const wins = results.filter(r => r.status === 'WIN').length;
  const losses = results.filter(r => r.status === 'LOSS').length;
  console.log(`[${pair}] Session done — ${wins}W / ${losses}L`);
}

// ---- Main gate loop ----
//
// Every gateWindowMs: scan all 7 pairs → pick highest confidence → send signal.
// Monitoring runs in background so the gate never waits for a session to finish.

async function main(): Promise<void> {
  if (!CONFIG.ssid || !CONFIG.botToken || !CONFIG.channelId) {
    console.error('FATAL: Missing IQ_SSID, BOT_TOKEN, or CHANNEL_ID in .env');
    process.exit(1);
  }

  initTelegram();
  await sendLog('🟢 VELTRIX v3 started — signal-only monitoring');

  console.log('🚀 VELTRIX v3 — signal-only mode');
  console.log(`   Pairs (${CONFIG.watchedPairs.length}): ${CONFIG.watchedPairs.join(', ')}`);
  console.log(`   Gate window: ${CONFIG.gateWindowMs / 60000}min | Min confidence: ${CONFIG.minConfidence}%`);
  console.log(`   Prep: ${CONFIG.prepMinutes}min | Expiry: ${CONFIG.expirySec / 60}min`);

  while (running) {
    const windowStart = Date.now();

    const signal = await scanBestSignal();

    if (signal) {
      const sent = await sendSignal(signal);
      if (sent) {
        // Fire-and-forget: monitoring runs in background while gate resets
        runMonitorSession(signal).catch(err =>
          console.error(`[${signal.pair}] Monitor error:`, err)
        );
      }
    }

    // Wait out the remainder of the gate window before next scan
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
