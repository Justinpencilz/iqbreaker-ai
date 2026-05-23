import 'dotenv/config';
import { CONFIG, SESSIONS, type SessionConfig } from './config.js';
import { createSdk, getCandles, resolveActive } from './sdk.js';
import { analyze } from './analysis.js';
import {
  initTelegram, sendSignal, sendSummary, sendLog,
  type TradeSession,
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

function addSeconds(d: Date, s: number): Date {
  return new Date(d.getTime() + s * 1000);
}

function addMinutes(d: Date, m: number): Date {
  return new Date(d.getTime() + m * 60_000);
}

/** Return the active trading session for the current WAT time, or null if between sessions. */
function getActiveSession(): SessionConfig | null {
  const now = new Date();
  const watHour = (now.getUTCHours() + CONFIG.timezoneOffset) % 24;
  return SESSIONS.find(s => watHour >= s.startHour && watHour < s.endHour) ?? null;
}

/** Return ms until the next session start (always > 0). */
function msUntilNextSession(): number {
  const now = new Date();
  const watHour = (now.getUTCHours() + CONFIG.timezoneOffset) % 24;
  const watSecOfDay = watHour * 3600 + now.getUTCMinutes() * 60 + now.getUTCSeconds();

  let minSec = Infinity;
  for (const s of SESSIONS) {
    let secsUntil = s.startHour * 3600 - watSecOfDay;
    if (secsUntil <= 0) secsUntil += 24 * 3600; // wrap to tomorrow
    minSec = Math.min(minSec, secsUntil);
  }
  return minSec * 1000;
}

// ---- Scan all pairs, return highest-confidence signal ----

async function scanBestSignal(sessionCfg: SessionConfig): Promise<TradeSession | null> {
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

      const candles = await getCandles(sdk, active.id, sessionCfg.candleTimeframeSec, sessionCfg.candleCount);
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
        // martingaleTimes: the two follow-up entry times shown in the signal
        const martingaleTimes: [Date, Date] = [
          addSeconds(entryTime, sessionCfg.expirySec),
          addSeconds(entryTime, 2 * sessionCfg.expirySec),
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

// ---- Fetch latest price (close of most recent candle at given timeframe) ----

async function fetchPrice(pair: string, timeframeSec: number): Promise<number | null> {
  let sdk;
  try {
    sdk = await createSdk();
  } catch {
    return null;
  }

  try {
    const active = await resolveActive(sdk, pair);
    if (!active) return null;
    const candles = await getCandles(sdk, active.id, timeframeSec, 2);
    if (candles.length === 0) return null;
    return candles[candles.length - 1].close;
  } catch {
    return null;
  } finally {
    if (sdk) await sdk.shutdown();
  }
}

// ---- Monitor one level ----

async function monitorLevel(
  pair: string,
  direction: 'call' | 'put',
  entryTime: Date,
  expiryTime: Date,
  timeframeSec: number,
): Promise<'WIN' | 'LOSS' | 'ERROR'> {
  await sleep(msUntil(entryTime));

  const entryPrice = await fetchPrice(pair, timeframeSec);
  if (entryPrice === null) {
    console.error(`[${pair}] Failed to fetch entry price`);
    return 'ERROR';
  }
  console.log(`[${pair}] Entry price: ${entryPrice}`);

  await sleep(msUntil(expiryTime));

  const exitPrice = await fetchPrice(pair, timeframeSec);
  if (exitPrice === null) {
    console.error(`[${pair}] Failed to fetch exit price`);
    return 'ERROR';
  }

  const won = direction === 'call' ? exitPrice > entryPrice : exitPrice < entryPrice;
  console.log(`[${pair}] Exit: ${exitPrice} → ${won ? 'WIN' : 'LOSS'}`);
  return won ? 'WIN' : 'LOSS';
}

// ---- Monitor a full session (initial trade + up to 2 martingale levels) ----
//
//   Initial trade:  entry = session.entryTime,         expiry = martingaleTimes[0]
//   Martingale 1:   entry = martingaleTimes[0],         expiry = martingaleTimes[1]
//   Martingale 2:   entry = martingaleTimes[1],         expiry = martingaleTimes[1] + expirySec

async function runMonitorSession(signal: TradeSession, sessionCfg: SessionConfig): Promise<void> {
  const { pair, direction } = signal;
  const mart2Expiry = addSeconds(signal.martingaleTimes[1], sessionCfg.expirySec);

  const levels = [
    { name: 'initial trade', entryTime: signal.entryTime,            expiryTime: signal.martingaleTimes[0] },
    { name: 'martingale 1',  entryTime: signal.martingaleTimes[0],   expiryTime: signal.martingaleTimes[1] },
    { name: 'martingale 2',  entryTime: signal.martingaleTimes[1],   expiryTime: mart2Expiry },
  ];

  let winnerName: string | null = null;
  let levelsPlayed = 0;

  for (const lvl of levels) {
    if (!running) break;
    levelsPlayed++;

    const status = await monitorLevel(pair, direction, lvl.entryTime, lvl.expiryTime, sessionCfg.candleTimeframeSec);
    console.log(`[${pair}] ${lvl.name}: ${status}`);

    if (status !== 'LOSS') {
      if (status === 'WIN') winnerName = lvl.name;
      break;
    }
  }

  const dirLabel = direction === 'call' ? 'BUY' : 'SELL';
  await sendSummary(pair, dirLabel, winnerName, levelsPlayed);
  console.log(`[${pair}] Done — ${winnerName ? 'WON on ' + winnerName : 'LOST (' + levelsPlayed + ' levels)'}`);
}

// ---- Main loop ----

async function main(): Promise<void> {
  if (!CONFIG.ssid || !CONFIG.botToken || !CONFIG.channelId) {
    console.error('FATAL: Missing IQ_SSID, BOT_TOKEN, or CHANNEL_ID in .env');
    process.exit(1);
  }

  initTelegram();
  await sendLog('🟢 VELTRIX v5 started');

  console.log('🚀 VELTRIX v5 — time-based sessions');
  console.log(`   Pairs (${CONFIG.watchedPairs.length}): ${CONFIG.watchedPairs.join(', ')}`);
  console.log(`   Sessions: ${SESSIONS.map(s => `${s.name} ${s.startHour}–${s.endHour}h (${s.expirySec / 60}m)`).join(' | ')}`);

  while (running) {
    const sessionCfg = getActiveSession();

    if (!sessionCfg) {
      const wait = msUntilNextSession();
      const mins = Math.round(wait / 60_000);
      console.log(`[gate] Outside session hours — sleeping ${mins}min until next session`);
      await sleep(wait);
      continue;
    }

    const windowStart = Date.now();
    console.log(`[gate] ${sessionCfg.name} — scanning ${CONFIG.watchedPairs.length} pairs (${sessionCfg.candleTimeframeSec / 60}m candles)`);

    const signal = await scanBestSignal(sessionCfg);

    if (signal) {
      const sent = await sendSignal(signal, sessionCfg);
      if (sent) {
        runMonitorSession(signal, sessionCfg).catch(err =>
          console.error(`[${signal.pair}] Monitor error:`, err)
        );
      }
    }

    if (running) {
      const elapsed = Date.now() - windowStart;
      const remaining = Math.max(0, sessionCfg.expirySec * 1000 - elapsed);
      console.log(`[gate] ${sessionCfg.name} — next scan in ${Math.round(remaining / 1000)}s`);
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
