// IQBreaker AI — Trade Execution
// ================================
// Fixed fractional position sizing + optional Smart Recovery

import { CONFIG } from './config.js';
import { ClientSdk, BlitzOptionsDirection, BalanceType, type BlitzOptionsActive, type BlitzOptionsOption } from '@quadcode-tech/client-sdk-js';

export interface TradeResult {
  success: boolean;
  direction: 'call' | 'put';
  amount: number;
  result: 'WIN' | 'LOSS' | 'ERROR';
  profitAmount: number;
  round: number;
}

/**
 * Calculate position size for the current round.
 * Round 0: baseAmount * riskFraction
 * Round N: previous stake * recoveryMultiplier (Smart Recovery only)
 */
export function calculateStake(round: number, previousStake: number = 0): number {
  if (round === 0) {
    return CONFIG.baseAmount * CONFIG.riskFraction;
  }
  if (CONFIG.smartRecovery) {
    return previousStake * CONFIG.recoveryMultiplier;
  }
  // Without Smart Recovery, same stake each round
  return CONFIG.baseAmount * CONFIG.riskFraction;
}

/**
 * Wait for the option to resolve by checking positions until the option
 * appears and is closed (has closeProfit set).
 */
async function waitForOptionResult(
  sdk: ClientSdk,
  option: BlitzOptionsOption,
  timeoutMs: number,
): Promise<{ win: boolean; profitAmount: number } | null> {
  const positions = await sdk.positions();
  const deadline = Date.now() + timeoutMs;

  while (Date.now() < deadline) {
    // Check opened positions first
    const openedPositions = positions.getOpenedPositions();
    for (const pos of openedPositions) {
      if (pos.externalId === option.id && pos.closeProfit !== undefined) {
        const profit = pos.closeProfit || 0;
        return { win: profit > 0, profitAmount: profit };
      }
    }

    // Check history
    const history = positions.getPositionsHistory();
    const histPos = await history.getPositionHistory(option.id);
    if (histPos) {
      const profit = histPos.closeProfit || 0;
      return { win: profit > 0, profitAmount: profit };
    }

    // Wait a bit before retrying
    await new Promise(r => setTimeout(r, 2000));
  }

  console.error('[trade] Timeout waiting for option result');
  return null;
}

/**
 * Execute a single trade on IQ Option via BlitzOptions.
 */
export async function executeTrade(
  sdk: ClientSdk,
  active: BlitzOptionsActive,
  direction: 'call' | 'put',
  amount: number,
  expirySec: number,
  round: number,
): Promise<TradeResult> {
  try {
    const blitzDirection = direction === 'call'
      ? BlitzOptionsDirection.Call
      : BlitzOptionsDirection.Put;

    const blitzOptions = await sdk.blitzOptions();
    const balanceType = CONFIG.balanceType === 'demo' ? BalanceType.Demo : BalanceType.Real;

    // Get balance to check if sufficient funds
    const balances = await sdk.balances();
    const demoBalance = balances.getBalances().find(b => b.type === BalanceType.Demo);
    const realBalance = balances.getBalances().find(b => b.type === BalanceType.Real);
    const balance = CONFIG.balanceType === 'demo' ? demoBalance : realBalance;

    if (!balance) {
      console.error('[trade] No suitable balance found');
      return { success: false, direction, amount, result: 'ERROR', profitAmount: 0, round };
    }

    const option = await blitzOptions.buy(
      active,
      blitzDirection,
      expirySec,
      amount,
      balance,
    );

    if (!option) {
      return { success: false, direction, amount, result: 'ERROR', profitAmount: 0, round };
    }

    console.log(`[trade] Option placed: id=${option.id}, expiry=${option.expiredAt.toISOString()}`);

    // Wait for the option to expire and check result
    const timeUntilExpiry = option.expiredAt.getTime() - Date.now();
    const waitTime = Math.max(timeUntilExpiry, 0) + 10000; // 10s grace for settlement

    const result = await waitForOptionResult(sdk, option, waitTime + 30000); // +30s buffer

    if (!result) {
      return { success: true, direction, amount, result: 'ERROR', profitAmount: 0, round };
    }

    return {
      success: true,
      direction,
      amount,
      result: result.win ? 'WIN' : 'LOSS',
      profitAmount: result.profitAmount,
      round,
    };
  } catch (err) {
    console.error('[trade] Execution error:', err);
    return { success: false, direction, amount, result: 'ERROR', profitAmount: 0, round };
  }
}

/**
 * Run a full IQBreaker trade session with Smart Recovery support.
 *
 * Flow:
 *   1. Execute initial trade (round 0)
 *   2. If WIN → done, report profit
 *   3. If LOSS → if Smart Recovery enabled, double stake, retry
 *   4. Repeat until WIN or max recovery rounds reached
 *   5. Report final outcome
 *
 * Returns the round number on which we won, or -1 if all rounds lost.
 */
export async function runTradeSession(
  sdk: ClientSdk,
  active: BlitzOptionsActive,
  direction: 'call' | 'put',
): Promise<{ winningRound: number; results: TradeResult[] }> {
  const results: TradeResult[] = [];
  let stake = calculateStake(0);
  const maxRounds = CONFIG.smartRecovery ? CONFIG.maxRecoveryRounds + 1 : 1;

  for (let round = 0; round < maxRounds; round++) {
    if (round > 0) {
      if (!CONFIG.smartRecovery) break;
      stake = calculateStake(round, stake);
    }

    console.log(`[trade] Round ${round}: ${direction} @ ${stake.toFixed(2)}`);

    const result = await executeTrade(sdk, active, direction, stake, CONFIG.expirySec, round);
    results.push(result);

    if (result.result === 'WIN') {
      console.log(`[trade] Round ${round} WON — profit: ${result.profitAmount.toFixed(2)}`);
      return { winningRound: round, results };
    }

    if (result.result === 'ERROR') {
      console.error(`[trade] Round ${round} ERROR — aborting session`);
      return { winningRound: -1, results };
    }

    // LOSS — continue to next recovery round if Smart Recovery is on
    console.log(`[trade] Round ${round} LOST`);

    if (!CONFIG.smartRecovery) break;
  }

  // All rounds lost
  return { winningRound: -1, results };
}