import { CONFIG } from './config.js';
import { createSdk, resolveActive } from './sdk.js';
import type { ClientSdk } from '@quadcode-tech/client-sdk-js';

// SDK facade types
interface BlitzOptions {
  getActives(): ActiveBlitz[];
  buy(active: ActiveBlitz, direction: number, expiry: number, amount: number, balance: any): Promise<{ id: number }>;
}
interface ActiveBlitz {
  id: number;
  ticker: string;
  localizationKey: string;
  canBeBoughtAt(t: Date): boolean;
  expirationTimes: number[];
}
interface Positions {
  getOpenedPositions(): any[];
  subscribeOnUpdatePosition(cb: Function): void;
  unsubscribeOnUpdatePosition(cb: Function): void;
}

const BlitzOptionsDirection = { Call: 0, Put: 1 };
const BalanceType = { Real: 0, Demo: 1 };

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
    const active = await resolveActive(sdk, pair);
    if (!active) {
      return { status: 'ERROR', pnl: 0, error: `Unknown pair: ${pair}` };
    }

    const blitzOptions = await (sdk as any).blitzOptions() as BlitzOptions;
    const activeObj = blitzOptions.getActives().find(a => a.id === active.id);
    if (!activeObj) {
      return { status: 'ERROR', pnl: 0, error: `${pair} not available in BlitzOptions` };
    }

    // Check if this expiry is available
    if (!activeObj.expirationTimes.includes(expirySec)) {
      // Fallback to nearest available
      const available = activeObj.expirationTimes.sort((a, b) => a - b);
      expirySec = available.find(e => e >= expirySec) ?? available[0] ?? expirySec;
    }

    const currentTime = new Date();
    if (!activeObj.canBeBoughtAt(currentTime)) {
      return { status: 'ERROR', pnl: 0, error: `${pair} market closed` };
    }

    const positions = await (sdk as any).positions() as Positions;
    const balances = await (sdk as any).balances();

    const wantLive = CONFIG.balanceType === 'live';
    let selectedBalance = balances.getBalances().find((b: any) =>
      b.type === (wantLive ? BalanceType.Real : BalanceType.Demo)
    );
    if (!selectedBalance) {
      selectedBalance = balances.getBalances().find((b: any) =>
        b.type === undefined || b.type === (wantLive ? BalanceType.Real : BalanceType.Demo)
      );
    }
    if (!selectedBalance) {
      return { status: 'ERROR', pnl: 0, error: wantLive ? 'No real balance' : 'No demo balance' };
    }

    const dir = direction === 'call' ? BlitzOptionsDirection.Call : BlitzOptionsDirection.Put;
    const option = await blitzOptions.buy(activeObj, dir, expirySec, amount, selectedBalance);

    // Wait for result
    const result = await waitForResult(positions, option.id, expirySec + 60);

    return result;
  } catch (err: any) {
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
      resolve(result);
    };

    const timer = setTimeout(() => {
      finish({ status: 'ERROR', pnl: 0, error: 'Result timeout' });
    }, timeoutSec * 1000);

    const existing = positions.getOpenedPositions().find((p: any) =>
      p.orderIds?.includes(optionId)
    );
    if (existing) externalId = existing.externalId;

    const callback = (pos: any) => {
      if (externalId === undefined && pos.orderIds?.includes(optionId)) {
        externalId = pos.externalId;
      }
      if (externalId !== undefined && pos.externalId === externalId && pos.status === 'closed') {
        const pnl = pos.closeProfit ?? 0;
        const reason = pos.closeReason ?? '';
        const status: TradeResult['status'] =
          reason === 'win' ? 'WIN' : reason === 'equal' ? 'TIE' : 'LOSS';
        finish({ status, pnl });
      }
    };

    positions.subscribeOnUpdatePosition(callback);

    const poll = setInterval(() => {
      const opened = positions.getOpenedPositions();
      if (externalId === undefined) {
        const match = opened.find((p: any) => p.orderIds?.includes(optionId));
        if (match) externalId = match.externalId;
      }
      if (externalId !== undefined) {
        const pos = opened.find((p: any) => p.externalId === externalId);
        if (pos?.status === 'closed') {
          const pnl = pos.closeProfit ?? 0;
          const reason = pos.closeReason ?? '';
          const status: TradeResult['status'] =
            reason === 'win' ? 'WIN' : reason === 'equal' ? 'TIE' : 'LOSS';
          finish({ status, pnl });
        }
      }
    }, 5_000);
  });
}
