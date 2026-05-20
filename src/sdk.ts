import { CONFIG } from './config.js';
import type { ClientSdk } from '@quadcode-tech/client-sdk-js';

/**
 * Creates an SDK instance connected to IQ Option.
 * Caller is responsible for calling shutdown() when done.
 */
export async function createSdk(): Promise<ClientSdk> {
  const { ClientSdk, SsidAuthMethod } = await import('@quadcode-tech/client-sdk-js');

  const sdk = await Promise.race([
    ClientSdk.create(
      CONFIG.wsUrl,
      CONFIG.platformId,
      new SsidAuthMethod(CONFIG.ssid),
      { host: CONFIG.host },
    ),
    new Promise<never>((_, reject) =>
      setTimeout(() => reject(new Error('SDK connection timed out after 120s')), 120_000)
    ),
  ]);

  return sdk;
}

/**
 * Fetch candles for a given pair.
 */
export async function getCandles(
  sdk: ClientSdk,
  activeId: number,
  timeframeSec: number,
  count: number,
) {
  const candlesFacade = await sdk.candles();
  return candlesFacade.getCandles(activeId, timeframeSec, { count });
}

/**
 * Resolve a pair string (e.g. "EURUSD-OTC") to an active instrument using turboOptions.
 * Used for analysis (candle data).
 */
export async function resolveActive(
  sdk: ClientSdk,
  pair: string,
): Promise<{ id: number; ticker: string; localizationKey: string } | null> {
  const turboOptions = await sdk.turboOptions();
  const normTicker = (s: string) =>
    s.toUpperCase().replace(/^front\./i, '').replace(/[-/\s]/g, '');

  const normalizedInput = normTicker(pair);
  const active = turboOptions.getActives().find(a =>
    normTicker(a.ticker) === normalizedInput ||
    normTicker(a.localizationKey) === normalizedInput
  );

  return active ?? null;
}

/**
 * Resolve a pair using blitzOptions (for trade execution).
 * Blitz options may have different active IDs than turbo options.
 */
export async function resolveActiveForTrade(
  sdk: ClientSdk,
  pair: string,
): Promise<{ id: number; ticker: string; localizationKey: string; canBeBoughtAt(t: Date): boolean; expirationTimes: number[] } | null> {
  const blitzOptions = await (sdk as any).blitzOptions();
  const normTicker = (s: string) =>
    s.toUpperCase().replace(/^front\./i, '').replace(/[-/\s]/g, '');

  const normalizedInput = normTicker(pair);
  const active = blitzOptions.getActives().find((a: any) =>
    normTicker(a.ticker) === normalizedInput ||
    normTicker(a.localizationKey) === normalizedInput
  );

  return active ?? null;
}
