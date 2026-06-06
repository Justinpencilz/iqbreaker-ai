// IQBreaker AI — Main Loop
// ===========================
// 24/7 scan cycle on EURUSD-OTC, every 3 minutes
// Auto-trade with fixed fractional sizing + optional Smart Recovery

import 'dotenv/config';
import { CONFIG } from './config.js';
import { createSdk, getCandles, resolveActive, resolveActiveForTrade } from './sdk.js';
import { analyze } from './analysis.js';
import { runTradeSession } from './trade.js';
import {
  initTelegram,
  sendSignal,
  sendTradeResult,
  sendLog,
  sendDailySummary,
  type TradeSignal,
  type SessionStats,
} from './telegram.js';

let running = true;
process.on('SIGINT', () => { running = false; });
process.on('SIGTERM', () => { running = false; });

// Stats tracking for daily summary
const stats: SessionStats = {
  totalSignals: 0,
  won: 0,
  lost: 0,
  errors: 0,
  profit: 0,
  bestConfidence: 0,
  worstConfidence: 100,
  pair: CONFIG.pair,
  smartRecoveryUsed: 0,
  smartRecoveryHelped: 0,
};

let lastSummaryDate = new Date().getDate();

// ---- Helpers ----

function sleep(ms: number): Promise<void> {
  return new Promise(r => setTimeout(r, ms));
}

function msUntil(d: Date): number {
  return Math.max(0, d.getTime() - Date.now());
}

// ---- Scan for signal ----

async function scanForSignal(): Promise<TradeSignal | null> {
  let sdk;
  try {
    sdk = await createSdk();
  } catch (err) {
    console.error('[scan] SDK connect failed:', err);
    return null;
  }

  try {
    const pair = CONFIG.pair;
    const active = await resolveActive(sdk, pair);
    if (!active) {
      console.error(`[scan] Unknown pair: ${pair}`);
      return null;
    }

    const candles = await getCandles(sdk, active.id, CONFIG.candleTimeframeSec, CONFIG.candleCount);
    if (candles.length < 30) {
      console.log(`[scan] ${pair}: insufficient candles (${candles.length})`);
      return null;
    }

    const result = analyze(candles);
    if (!result) {
      console.log(`[scan] ${pair}: no consensus (need ≥3/4 votes)`);
      return null;
    }

    console.log(`[scan] ${pair}: ${result.direction} @ ${result.confidence}% (${result.votes.totalCall}C / ${result.votes.totalPut}P)`);

    return {
      pair,
      direction: result.direction,
      confidence: result.confidence,
      votes: result.votes,
      timestamp: new Date(),
    };
  } finally {
    if (sdk) await sdk.shutdown();
  }
}

// ---- Execute trade ----

async function executeSignal(signal: TradeSignal): Promise<void> {
  const { pair, direction } = signal;

  let sdk;
  try {
    sdk = await createSdk();
  } catch (err) {
    console.error('[exec] SDK connect failed:', err);
    await sendLog(`⚠️ Trade failed — SDK connection error on ${pair}`);
    stats.errors++;
    return;
  }

  try {
    const active = await resolveActiveForTrade(sdk, pair);
    if (!active) {
      console.error(`[exec] Cannot resolve ${pair} for trading`);
      await sendLog(`⚠️ Trade failed — cannot resolve ${pair}`);
      stats.errors++;
      return;
    }

    console.log(`[exec] Trading ${pair} ${direction}...`);

    const { winningRound, results } = await runTradeSession(sdk, active, direction);

    // Send result to Telegram
    await sendTradeResult(pair, direction, results);

    // Update stats
    stats.totalSignals++;
    if (winningRound >= 0) {
      stats.won++;
      const profit = results
        .filter(t => t.result === 'WIN')
        .reduce((s, t) => s + t.profitAmount, 0);
      stats.profit += profit;

      if (winningRound > 0) {
        stats.smartRecoveryUsed++;
        stats.smartRecoveryHelped++;
      }

      if (signal.confidence > stats.bestConfidence) stats.bestConfidence = signal.confidence;
    } else if (results.some(t => t.result === 'ERROR')) {
      stats.errors++;
    } else {
      stats.lost++;
      const loss = results.reduce((s, t) => s + Math.abs(t.profitAmount), 0);
      stats.profit -= loss;

      if (results.length > 1) stats.smartRecoveryUsed++;

      if (signal.confidence < stats.worstConfidence) stats.worstConfidence = signal.confidence;
    }

    // Log to console
    console.log(`[exec] ${pair} ${direction}: ${winningRound >= 0 ? `WON (round ${winningRound})` : 'LOST'}`);
  } catch (err) {
    console.error('[exec] Trade session error:', err);
    await sendLog(`⚠️ Trade error on ${pair}: ${(err as Error).message}`);
    stats.errors++;
    return;
  } finally {
    if (sdk) await sdk.shutdown();
  }
}

// ---- Daily summary check ----

async function checkDailySummary(): Promise<void> {
  const today = new Date().getDate();
  if (today !== lastSummaryDate && stats.totalSignals > 0) {
    await sendDailySummary(stats);

    // Reset stats
    stats.totalSignals = 0;
    stats.won = 0;
    stats.lost = 0;
    stats.errors = 0;
    stats.profit = 0;
    stats.bestConfidence = 0;
    stats.worstConfidence = 100;
    stats.smartRecoveryUsed = 0;
    stats.smartRecoveryHelped = 0;

    lastSummaryDate = today;
  }
}

// ---- Main loop ----

async function main(): Promise<void> {
  if (!CONFIG.ssid || !CONFIG.botToken || !CONFIG.channelId) {
    console.error('FATAL: Missing IQ_SSID, BOT_TOKEN, or CHANNEL_ID in .env');
    process.exit(1);
  }

  initTelegram();
  await sendLog('🧠 IQBreaker AI started');

  console.log('🧠 IQBreaker AI — 24/7 Auto-Trading Bot');
  console.log(`   Pair: ${CONFIG.pair}`);
  console.log(`   Scan Interval: ${CONFIG.scanIntervalSec / 60}m`);
  console.log(`   Expiry: ${CONFIG.expirySec / 60}m`);
  console.log(`   Candle TF: ${CONFIG.candleTimeframeSec / 60}m`);
  console.log(`   Risk: ${(CONFIG.riskFraction * 100).toFixed(1)}% per trade`);
  console.log(`   Smart Recovery: ${CONFIG.smartRecovery ? `ON (${CONFIG.maxRecoveryRounds} rounds, ${CONFIG.recoveryMultiplier}×)` : 'OFF'}`);

  while (running) {
    const windowStart = Date.now();

    console.log(`[gate] Scanning ${CONFIG.pair}...`);

    const signal = await scanForSignal();

    if (signal) {
      // Send signal to Telegram
      const sent = await sendSignal(signal);

      if (sent) {
        console.log(`[gate] Signal sent: ${signal.direction} @ ${signal.confidence}%`);
        // Execute the trade immediately
        await executeSignal(signal);
      }
    } else {
      // No signal this window — optional: notify channel
      console.log(`[gate] No signal for ${CONFIG.pair}`);
    }

    // Check for daily summary rollover
    await checkDailySummary();

    // Gate: wait for the remaining interval
    if (running) {
      const elapsed = Date.now() - windowStart;
      const remaining = Math.max(
        CONFIG.scanIntervalSec * 1000 - elapsed,
        CONFIG.expirySec * 1000, // ensure expiry has passed before next scan
      );
      const remainingSec = Math.round(remaining / 1000);
      console.log(`[gate] Next scan in ${remainingSec}s`);
      await sleep(remaining);
    }
  }

  // Send final summary before stopping
  if (stats.totalSignals > 0) {
    await sendDailySummary(stats);
  }
  await sendLog('🔴 IQBreaker stopped');
  console.log('IQBreaker stopped gracefully');
}

main().catch(err => {
  console.error('FATAL:', err);
  process.exit(1);
});