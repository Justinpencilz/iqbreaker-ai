import 'dotenv/config';
import { CONFIG } from './config.js';
import { createSdk, getCandles, resolveActive } from './sdk.js';
import { analyze } from './analysis.js';
import {
  initTelegram, sendSignal, sendResult, sendSummary, sendLog,
  type TradeSession,
} from './telegram.js';
import { executeTrade } from './trade.js';
import { saveSession, clearSession, loadState, clearState } from './state.js';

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

// ---- Scan a single pair for a signal ----

async function scanPair(pair: string): Promise<TradeSession | null> {
  let sdk;
  try {
    sdk = await createSdk();
  } catch (err) {
    console.error(`[${pair}] SDK connect failed:`, err);
    return null;
  }

  try {
    const active = await resolveActive(sdk, pair);
    if (!active) {
      console.warn(`[${pair}] Unknown pair`);
      return null;
    }

    const candles = await getCandles(sdk, active.id, CONFIG.candleTimeframeSec, CONFIG.candleCount);
    if (candles.length < 30) return null;

    const result = analyze(candles);
    if (!result || result.confidence < CONFIG.minConfidence) {
      console.log(`[${pair}] No signal — ${result ? result.confidence + '%' : 'insufficient data'}`);
      return null;
    }

    const now = new Date();
    const entryTime = addMinutes(now, CONFIG.prepMinutes);
    const expMin = CONFIG.expirySec / 60;

    // Three martingale level times shown in Telegram:
    //   levelTimes[0] = entry + 5min  → Martingale Level 1 fire time
    //   levelTimes[1] = entry + 10min → Martingale Level 2 fire time
    //   levelTimes[2] = entry + 15min → Martingale Level 3 fire time (display only)
    const levelTimes = [
      addMinutes(entryTime, expMin),
      addMinutes(entryTime, 2 * expMin),
      addMinutes(entryTime, 3 * expMin),
    ];

    console.log(`[${pair}] SIGNAL: ${result.direction} @ ${result.confidence}% — entry in ${CONFIG.prepMinutes}m`);
    return {
      pair,
      direction: result.direction,
      confidence: result.confidence,
      entryTime,
      levelTimes,
    };
  } finally {
    if (sdk) await sdk.shutdown();
  }
}

// ---- Execute a full trade session for a pair ----

async function runSession(session: TradeSession): Promise<void> {
  const { pair, direction } = session;
  const results: { level: number; status: string; amount: number; pnl: number }[] = [];

  // Three explicit trade steps — no index arithmetic, no ambiguity:
  //   Step 1: Initial trade at entryTime                ($1 × 1.0)
  //   Step 2: Martingale L1 at levelTimes[0] = +5min   ($1 × 2.5) — only if Step 1 lost
  //   Step 3: Martingale L2 at levelTimes[1] = +10min  ($1 × 6.0) — only if Step 2 lost
  const steps: { level: number; amount: number; waitUntil: Date }[] = [
    { level: 1, amount: CONFIG.baseAmount * CONFIG.martingaleMultipliers[0], waitUntil: session.entryTime },
    { level: 2, amount: CONFIG.baseAmount * CONFIG.martingaleMultipliers[1], waitUntil: session.levelTimes[0] },
    { level: 3, amount: CONFIG.baseAmount * CONFIG.martingaleMultipliers[2], waitUntil: session.levelTimes[1] },
  ];

  saveSession(pair);

  for (const step of steps) {
    if (!running) break;

    const waitMs = msUntil(step.waitUntil);
    if (waitMs > 0) {
      console.log(`[${pair}] L${step.level} in ${Math.round(waitMs / 1000)}s ($${step.amount})`);
      await sleep(waitMs);
    }
    if (!running) break;

    console.log(`[${pair}] Executing L${step.level}: ${direction} $${step.amount}`);
    const tradeResult = await executeTrade(pair, direction, step.amount, CONFIG.expirySec);

    results.push({ level: step.level, status: tradeResult.status, amount: step.amount, pnl: tradeResult.pnl });
    await sendResult(pair, step.level, tradeResult.status, direction.toUpperCase(), tradeResult.pnl);

    console.log(`[${pair}] L${step.level}: ${tradeResult.status} PnL=$${tradeResult.pnl.toFixed(2)}`);

    if (tradeResult.status !== 'LOSS') break;
  }

  clearSession(pair);
  await sendSummary(pair, direction.toUpperCase(), results);

  const wins = results.filter(r => r.status === 'WIN').length;
  const losses = results.filter(r => r.status === 'LOSS').length;
  console.log(`[${pair}] Session done — ${wins}W / ${losses}L`);
}

// ---- Per-pair independent loop ----

async function runPair(pair: string): Promise<void> {
  while (running) {
    const session = await scanPair(pair);

    if (!session) {
      if (running) await sleep(CONFIG.scanIntervalMs);
      continue;
    }

    const sent = await sendSignal(session);
    if (!sent) {
      console.error(`[${pair}] Failed to send signal to channel`);
      if (running) await sleep(CONFIG.scanIntervalMs);
      continue;
    }

    await runSession(session);

    if (running) {
      console.log(`[${pair}] Cooling down ${CONFIG.cooldownMs / 1000}s before next scan`);
      await sleep(CONFIG.cooldownMs);
    }
  }
}

// ---- Main ----

async function main(): Promise<void> {
  if (!CONFIG.ssid || !CONFIG.botToken || !CONFIG.channelId) {
    console.error('FATAL: Missing IQ_SSID, BOT_TOKEN, or CHANNEL_ID in .env');
    process.exit(1);
  }

  initTelegram();

  // Crash recovery: warn channel if sessions were interrupted
  const stale = loadState();
  if (stale.length > 0) {
    const pairList = stale.map(s => s.pair).join(', ');
    await sendLog(`⚠️ Restarted mid-session — lost pending trades: ${pairList}`);
    clearState();
  }

  await sendLog('🟢 VELTRIX started — all pairs active');

  console.log('🚀 VELTRIX — concurrent per-pair trading');
  console.log(`   Pairs (${CONFIG.watchedPairs.length}): ${CONFIG.watchedPairs.join(', ')}`);
  console.log(`   Scan interval: ${CONFIG.scanIntervalMs / 1000}s | Min confidence: ${CONFIG.minConfidence}%`);
  console.log(`   Prep: ${CONFIG.prepMinutes}min | Expiry: ${CONFIG.expirySec / 60}min | Cooldown: ${CONFIG.cooldownMs / 1000}s`);
  console.log(`   Balance: ${CONFIG.balanceType} | Base: $${CONFIG.baseAmount} | Martingale: ${CONFIG.martingaleMultipliers.join('x / ')}x`);

  // Stagger pair starts to avoid simultaneous SDK connection storms
  await Promise.all(
    CONFIG.watchedPairs.map(async (pair, i) => {
      if (i > 0) await sleep(i * 8_000); // 8s stagger between each pair
      return runPair(pair);
    }),
  );

  await sendLog('🔴 VELTRIX stopped');
  console.log('VELTRIX stopped gracefully');
}

main().catch(err => {
  console.error('FATAL:', err);
  process.exit(1);
});
