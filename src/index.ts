// IQBreaker AI — Multi-Account Auto-Trading Engine
// ===================================================

import 'dotenv/config';
import { CONFIG } from './config.js';
import { createSdk, getCandles, resolveActive, resolveActiveForTrade } from './sdk.js';
import { analyze } from './analysis.js';
import { executeTrade, calculateStake } from './trade.js';
import { initTelegram, sendSignal, sendLog, type TradeSignal } from './telegram.js';
import { initUserBot, sendUserResult } from './bot.js';
import { getActiveAccounts, recordTrade } from './db.js';

let running = true;
process.on('SIGINT', () => { running = false; });
process.on('SIGTERM', () => { running = false; });

function sleep(ms: number): Promise<void> {
  return new Promise(r => setTimeout(r, ms));
}

// ---- Scan for signal ----

async function scanForSignal(): Promise<TradeSignal | null> {
  let sdk;
  try {
    sdk = await createSdk(CONFIG.ssid);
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
      console.log(`[scan] ${pair}: no consensus (need ≥3/5 votes)`);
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

// ---- Execute trade for ONE user with their SSID ----

async function tradeForUser(
  telegramId: number,
  userSsid: string,
  direction: 'call' | 'put',
  riskFraction: number,
  smartRecovery: boolean,
  maxRecoveryRounds: number,
  balanceType: 'demo' | 'real',
  pair: string,
): Promise<void> {
  let sdk;
  try {
    sdk = await createSdk(userSsid);
  } catch (err) {
    console.error(`[user ${telegramId}] SDK connect failed:`, err);
    await sendUserResult(telegramId, `⚠️ ${pair} — Connection error, trade skipped.`);
    return;
  }

  try {
    const active = await resolveActiveForTrade(sdk, pair);
    if (!active) {
      console.error(`[user ${telegramId}] Cannot resolve ${pair} for trading`);
      await sendUserResult(telegramId, `⚠️ ${pair} — Instrument not available.`);
      return;
    }

    const dirLabel = direction === 'call' ? 'BUY' : 'SELL';
    const stake = CONFIG.baseAmount * riskFraction;
    const maxRounds = smartRecovery ? maxRecoveryRounds + 1 : 1;

    console.log(`[user ${telegramId}] Trading ${pair} ${direction} @ ${stake.toFixed(2)}`);

    let lastResult = null;
    let round = 0;
    let currentStake = stake;

    for (round = 0; round < maxRounds; round++) {
      if (round > 0) {
        if (!smartRecovery) break;
        currentStake = currentStake * CONFIG.recoveryMultiplier;
      }

      console.log(`[user ${telegramId}] Round ${round}: ${dirLabel} @ ${currentStake.toFixed(2)}`);

      const result = await executeTrade(
        sdk, active, direction, currentStake, CONFIG.expirySec, round,
      );

      lastResult = result;

      if (result.result === 'WIN') {
        recordTrade(telegramId, true, result.profitAmount);

        const roundLabel = round === 0 ? 'initial trade' : `martingale ${round}`;
        await sendUserResult(
          telegramId,
          `✅ ${pair} ${dirLabel} — WON on ${roundLabel} (+${result.profitAmount.toFixed(2)})`,
        );
        console.log(`[user ${telegramId}] WON round ${round}`);
        return;
      }

      if (result.result === 'ERROR') {
        console.error(`[user ${telegramId}] ERROR round ${round}`);
        await sendUserResult(telegramId, `⚠️ ${pair} — Trade error on round ${round + 1}.`);
        return;
      }

      // LOSS
      console.log(`[user ${telegramId}] LOST round ${round}`);

      if (!smartRecovery) break;
    }

    // All rounds lost
    const totalLoss = lastResult ? Math.abs(lastResult.profitAmount) : 0; // simplified
    recordTrade(telegramId, false, -totalLoss);

    await sendUserResult(
      telegramId,
      `❌ ${pair} ${dirLabel} — LOST (${round + 1} level${round > 0 ? 's' : ''})`,
    );
    console.log(`[user ${telegramId}] LOST all rounds`);
  } catch (err) {
    console.error(`[user ${telegramId}] Trade error:`, err);
    await sendUserResult(telegramId, `⚠️ ${pair} — Trade failed: ${(err as Error).message}`);
  } finally {
    if (sdk) await sdk.shutdown();
  }
}

// ---- Main loop ----

async function main(): Promise<void> {
  if (!CONFIG.botToken || !CONFIG.channelId) {
    console.error('FATAL: Missing BOT_TOKEN or CHANNEL_ID in .env');
    process.exit(1);
  }

  // Initialize Telegram bots
  initTelegram();
  const userBot = initUserBot();

  // Start the user bot (handles /link, /status, etc.)
  userBot.launch().catch(err => {
    console.error('User bot launch error:', err);
  });

  await sendLog('🤖 IQBreaker AI started — multi-account mode');

  console.log('🧠 IQBreaker AI — Multi-Account Auto-Trader');
  console.log(`   Pair: ${CONFIG.pair}`);
  console.log(`   Scan: ${CONFIG.scanIntervalSec / 60}m | Expiry: ${CONFIG.expirySec / 60}m`);
  console.log(`   Risk: ${(CONFIG.riskFraction * 100).toFixed(1)}% (default)`);
  console.log(`   Smart Recovery: ${CONFIG.smartRecovery ? 'ON' : 'OFF'}`);

  while (running) {
    const windowStart = Date.now();

    // Get linked users
    const activeUsers = getActiveAccounts();
    console.log(`[gate] Scanning ${CONFIG.pair}... (${activeUsers.length} active user${activeUsers.length !== 1 ? 's' : ''})`);

    const signal = await scanForSignal();

    if (signal) {
      // Broadcast signal to public channel
      await sendSignal(signal);

      console.log(`[gate] Signal: ${signal.direction} @ ${signal.confidence}%`);

      if (activeUsers.length > 0) {
        console.log(`[gate] Trading for ${activeUsers.length} user${activeUsers.length !== 1 ? 's' : ''}...`);

        // Trade for each linked user
        const tradePromises = activeUsers.map(user =>
          tradeForUser(
            user.telegramId,
            user.iqSsid,
            signal.direction,
            user.riskFraction,
            user.smartRecovery,
            user.maxRecoveryRounds,
            user.balanceType,
            signal.pair,
          ).catch(err => console.error(`[user ${user.telegramId}] Fatal:`, err)),
        );

        await Promise.all(tradePromises);
        console.log(`[gate] All users processed`);
      } else {
        console.log(`[gate] No linked users — signal broadcast only`);
      }
    } else {
      console.log(`[gate] No signal for ${CONFIG.pair}`);
    }

    // Gate: wait for next scan
    if (running) {
      const elapsed = Date.now() - windowStart;
      const remaining = Math.max(
        CONFIG.scanIntervalSec * 1000 - elapsed,
        CONFIG.expirySec * 1000,
      );
      console.log(`[gate] Next scan in ${Math.round(remaining / 1000)}s`);
      await sleep(remaining);
    }
  }

  await sendLog('🔴 IQBreaker stopped');
  userBot.stop();
  console.log('IQBreaker stopped gracefully');
}

main().catch(err => {
  console.error('FATAL:', err);
  process.exit(1);
});