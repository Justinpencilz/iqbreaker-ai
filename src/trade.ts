import { CONFIG } from './config.js';
import { createSdk, resolveActiveForTrade } from './sdk.js';
import {
  BlitzOptionsDirection,
  BalanceType,
  type ClientSdk,
  type Positions,
  type Position,
} from '@quadcode-tech/client-sdk-js';

export interface TradeResult {
  status: 'WIN' | 'LOSS' | 'TIE' | 'ERROR';
  pnl: number;
  error?: string;
}

const normTicker = (s: string) =>
  s.toUpperCase().replace(/^front\./i, '').replace(/[-\/\s]/g, '');

/**
 * Place a single binary option trade.
 * Uses a fresh SDK connection per call.
 */
export async function executeTrade(
  pair: string,
  direction: 'call' | 'put',
  amount: number,
  expirySec: number,
): Promise<TradeResult> {
  let sdk: ClientSdk;
  try {
    sdk = await createSdk();
  } catch (err) {
    return { status: 'ERROR', pnl: 0, error: `SDK connect failed: ${err}` };
  }

  try {
    const activeObj = await resolveActiveForTrade(sdk, pair);
    if (!activeObj) {
      return { status: 'ERROR', pnl: 0, error: `Unknown pair in BlitzOptions: ${pair}` };
    }

    const blitzOptions = await sdk.blitzOptions();

    // Check if this expiry is available
    if (!activeObj.expirationTimes.includes(expirySec)) {
      const available = [...activeObj.expirationTimes].sort((a, b) => a - b);
      expirySec = available.find(e => e >= expirySec) ?? available[0] ?? expirySec;
    }

    const currentTime = new Date();
    if (!activeObj.canBeBoughtAt(currentTime)) {
      return { status: 'ERROR', pnl: 0, error: `${pair} market closed` };
    }

    const positions = await sdk.positions();
    const balances = await sdk.balances();

    const wantDemo = CONFIG.balanceType !== 'live';
    const wantType = wantDemo ? BalanceType.Demo : BalanceType.Real;
    const selectedBalance = balances.getBalances().find(b => b.type === wantType);
    if (!selectedBalance) {
      return { status: 'ERROR', pnl: 0, error: wantDemo ? 'No demo balance' : 'No real balance' };
    }

    const dir = direction === 'call' ? BlitzOptionsDirection.Call : BlitzOptionsDirection.Put;
    const option = await blitzOptions.buy(activeObj, dir, expirySec, amount, selectedBalance);

    // Wait for result
    const result = await waitForResult(positions, option.id, expirySec + 60);

    return result;
  } catch (err: any) {
    console.error(`[trade] ERROR: ${err?.message ?? err}`);
    return { status: 'ERROR', pnl: 0, error: `${err?.message ?? err}` };
  } finally {
    await sdk.shutdown();
  }
}

function waitForResult(
  positions: Positions,
  optionId: number,
  timeoutSec: number,
): Promise<TradeResult> {
  return new Promise(resolve => {
    let externalId: number | undefined;
    let done = false;

    const finish = (result: TradeResult) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      clearInterval(poll);
      positions.unsubscribeOnUpdatePosition(callback);
      resolve(result);
    };

    const timer = setTimeout(() => {
      finish({ status: 'ERROR', pnl: 0, error: 'Result timeout' });
    }, timeoutSec * 1000);

    const resolveFromPosition = (pos: Position) => {
      const pnl = pos.closeProfit ?? 0;
      const reason = pos.closeReason ?? '';
      const status: TradeResult['status'] =
        reason === 'win' ? 'WIN' : reason === 'equal' ? 'TIE' : 'LOSS';
      finish({ status, pnl });
    };

    const existing = positions.getOpenedPositions().find(p => p.orderIds?.includes(optionId));
    if (existing) externalId = existing.externalId;

    const callback = (pos: Position) => {
      if (externalId === undefined && pos.orderIds?.includes(optionId)) {
        externalId = pos.externalId;
      }
      if (externalId !== undefined && pos.externalId === externalId && pos.status === 'closed') {
        resolveFromPosition(pos);
      }
    };

    positions.subscribeOnUpdatePosition(callback);

    const poll = setInterval(() => {
      const opened = positions.getOpenedPositions();
      if (externalId === undefined) {
        const match = opened.find(p => p.orderIds?.includes(optionId));
        if (match) externalId = match.externalId;
      }
      if (externalId !== undefined) {
        const pos = opened.find(p => p.externalId === externalId);
        if (pos?.status === 'closed') {
          resolveFromPosition(pos);
        }
      }
    }, 5_000);
  });
}
