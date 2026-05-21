import 'dotenv/config';
import { CONFIG } from './config.js';
import { createSdk, getCandles, resolveActive } from './sdk.js';
import { analyze, type AnalysisResult } from './analysis.js';
import {
  initTelegram, sendSignal, sendResult, sendSummary, sendLog,
  type TradeSession,
} from './telegram.js';
import { executeTrade, type TradeResult } from './trade.js';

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
  return new Date(d.getTime() + m * 60 * 1000);
}

// ---- Signal scanning ----

async function scanForSignal(): Promise<TradeSession | null> {
  let sdk;
  try {
    sdk = await createSdk();
  } catch (err) {
    console.error('[scan] SDK connection failed:', err);
    return null;
  }

  try {
    let best: { pair: string; result: AnalysisResult } | null = null;

    for (const pair of CONFIG.watchedPairs) {
      const active = await resolveActive(sdk, pair);
      if (!active) {
        console.warn(`[scan] Unknown pair: ${pair}`);
        continue;
      }

      const candles = await getCandles(sdk, active.id, CONFIG.candleTimeframeSec, CONFIG.candleCount);
      if (candles.length < 30) continue;

      const result = analyze(candles);
      if (!result || result.confidence < CONFIG.minConfidence) continue;

      console.log(`[scan] ${pair}: ${result.direction} @ ${result.confidence}%`);
      if (!best || result.confidence > best.result.confidence) {
        best = { pair, result };
      }
    }

    if (!best) return null;

    const { pair, result } = best;
    const now = new Date();
    const entryTime = addMinutes(now, CONFIG.prepMinutes);
    const interval = CONFIG.expirySec / 60;
    const levelTimes = [
      addMinutes(entryTime, interval),
      addMinutes(entryTime, 2 * interval),
      addMinutes(entryTime, 3 * interval),
    ];

    console.log(`[scan] BEST SIGNAL: ${pair} ${result.direction} @ ${result.confidence}%`);
    return { pair, direction: result.direction, confidence: result.confidence, entryTime, levelTimes };
  } catch (err) {
    console.error('[scan] Error:', err);
  } finally {
    if (sdk) await sdk.shutdown();
  }

  return null;
}

// ---- Trade session execution ----

async function runTradeSession(session: TradeSession): Promise<void> {
  console.log(`[session] ${session.pair} ${session.direction} — waiting ${CONFIG.prepMinutes}m for entry...`);

  // Wait until entry time
  await sleep(msUntil(session.entryTime));
  if (!running) return;

  const results: { level: number; status: string; amount: number; pnl: number }[] = [];

  for (let level = 0; level < 3; level++) {
    if (!running) break;

    // Wait until this level's scheduled time
    if (level > 0) {
      const waitMs = msUntil(session.levelTimes[level - 1]);
      if (waitMs > 1000) {
        console.log(`[session] Level ${level + 1} in ${Math.round(waitMs / 1000)}s`);
        await sleep(waitMs);
        if (!running) break;
      }
    }

    const amount = CONFIG.baseAmount * CONFIG.martingaleMultipliers[level];
    console.log(`[session] L${level + 1}: ${session.pair} ${session.direction} $${amount}`);

    const tradeResult: TradeResult = await executeTrade(
      session.pair,
      session.direction,
      amount,
      CONFIG.expirySec,
    );

    // Save & report
    results.push({
      level: level + 1,
      status: tradeResult.status,
      amount,
      pnl: tradeResult.pnl,
    });

    await sendResult(
      session.pair,
      level + 1,
      tradeResult.status,
      session.direction.toUpperCase(),
      tradeResult.pnl,
    );

    console.log(`[session] L${level + 1}: ${tradeResult.status} PnL=$${tradeResult.pnl.toFixed(2)}`);

    // If WIN, TIE, or ERROR, stop martingale chain
    if (tradeResult.status === 'WIN' || tradeResult.status === 'TIE' || tradeResult.status === 'ERROR') break;
  }

  // Send session summary
  await sendSummary(session.pair, session.direction.toUpperCase(), results);
  console.log(`[session] ${session.pair} done — ${results.filter(r => r.status === 'WIN').length}W / ${results.filter(r => r.status === 'LOSS').length}L`);
}

// ---- Main loop ----

async function main(): Promise<void> {
  if (!CONFIG.ssid || !CONFIG.botToken || !CONFIG.channelId) {
    console.error('FATAL: Missing IQ_SSID, BOT_TOKEN, or CHANNEL_ID in .env');
    process.exit(1);
  }

  initTelegram();
  await sendLog('🟢 VELTRIX bot started — tracking mode');

  console.log(`🚀 VELTRIX bot`);
  console.log(`   Pairs: ${CONFIG.watchedPairs.join(', ')}`);
  console.log(`   Min confidence: ${CONFIG.minConfidence}%`);
  console.log(`   Prep time: ${CONFIG.prepMinutes}min | Expiry: ${CONFIG.expirySec / 60}min`);
  console.log(`   Balance: ${CONFIG.balanceType} | Base amount: $${CONFIG.baseAmount}`);
  console.log(`   Martingale: ${CONFIG.martingaleMultipliers.join('x, ')}x`);

  while (running) {
    // 1. Scan for a signal
    const signal = await scanForSignal();
    if (!signal) {
      // No signal — wait 60s, try again
      if (running) await sleep(60_000);
      continue;
    }

    // 2. Send signal to channel
    const sent = await sendSignal(signal);
    if (!sent) {
      console.error('[main] Failed to send signal to channel');
      if (running) await sleep(60_000);
      continue;
    }

    // 3. Run the full trade session (prep → entry → martingale → results)
    await runTradeSession(signal);

    // 4. Cooldown before next scan (avoid immediate re-signal)
    console.log('[main] Session complete. Cooling down 2min...');
    if (running) await sleep(120_000);
  }

  await sendLog('🔴 VELTRIX bot stopped');
  console.log('VELTRIX stopped gracefully');
}

main().catch(err => {
  console.error('FATAL:', err);
  process.exit(1);
});
