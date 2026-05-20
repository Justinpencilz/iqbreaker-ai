import 'dotenv/config';
import { CONFIG } from './config.js';
import { createSdk, getCandles, resolveActive } from './sdk.js';
import { analyze } from './analysis.js';
import { initTelegram, sendSignal, sendLog } from './telegram.js';

// Prevent sending duplicate signals for the same pair+direction
const lastSent = new Map<string, number>(); // key -> timestamp
const COOLDOWN_MS = 10 * 60 * 1000; // 10min between same pair+direction signals

let running = true;

process.on('SIGINT', () => { running = false; });
process.on('SIGTERM', () => { running = false; });

async function checkSignals(): Promise<void> {
  let sdk;
  try {
    sdk = await createSdk();
  } catch (err) {
    console.error('[check] SDK connection failed:', err);
    return;
  }

  try {
    for (const pair of CONFIG.watchedPairs) {
      const active = await resolveActive(sdk, pair);
      if (!active) {
        console.warn(`[check] Unknown pair: ${pair}`);
        continue;
      }

      const candles = await getCandles(sdk, active.id, CONFIG.candleTimeframeSec, CONFIG.candleCount);
      if (candles.length < 30) {
        console.warn(`[check] ${pair}: only ${candles.length} candles, skipping`);
        continue;
      }

      const closes = candles.map(c => c.close);
      const result = analyze(closes);
      if (!result) {
        console.log(`[check] ${pair}: no clear signal`);
        continue;
      }

      if (result.confidence < CONFIG.minConfidence) {
        console.log(`[check] ${pair}: ${result.direction} @ ${result.confidence}% — below threshold`);
        continue;
      }

      // Dedup check: same pair+direction within cooldown
      const dedupKey = `${pair}:${result.direction}`;
      const lastTime = lastSent.get(dedupKey) ?? 0;
      if (Date.now() - lastTime < COOLDOWN_MS) {
        console.log(`[check] ${pair}: ${result.direction} — within cooldown, skipping`);
        continue;
      }

      // Find available expiry for this pair
      const turboOptions = await sdk.turboOptions();
      const activeObj = turboOptions.getActives().find(a => a.id === active.id);
      const expirySec = activeObj?.expirationTimes?.[0] ?? 60;

      // Send the signal
      const sent = await sendSignal({
        pair,
        direction: result.direction,
        confidence: result.confidence,
        expirySec,
        details: result.details,
      });

      if (sent) {
        lastSent.set(dedupKey, Date.now());
        console.log(`[signal] ${pair}: ${result.direction} @ ${result.confidence}% ✅`);
      }
    }
  } catch (err) {
    console.error('[check] Analysis error:', err);
  } finally {
    await sdk.shutdown();
  }
}

async function main(): Promise<void> {
  if (!CONFIG.ssid) {
    console.error('FATAL: IQ_SSID is not set in .env');
    process.exit(1);
  }
  if (!CONFIG.botToken || !CONFIG.channelId) {
    console.error('FATAL: BOT_TOKEN or CHANNEL_ID not set in .env');
    process.exit(1);
  }

  initTelegram();

  console.log(`🚀 VELTRIX signal bot started`);
  console.log(`   Pairs: ${CONFIG.watchedPairs.join(', ')}`);
  console.log(`   Interval: ${CONFIG.checkIntervalMs / 1000}s`);
  console.log(`   Min confidence: ${CONFIG.minConfidence}%`);
  console.log(`   Channel: ${CONFIG.channelId}`);

  await sendLog('🟢 VELTRIX signal bot started');

  // Immediate first check, then every interval
  while (running) {
    const start = Date.now();
    await checkSignals();
    const elapsed = Date.now() - start;

    if (!running) break;

    const remaining = Math.max(1000, CONFIG.checkIntervalMs - elapsed);
    console.log(`[main] Check complete in ${elapsed}ms. Next in ${Math.round(remaining / 1000)}s`);
    await sleep(remaining);
  }

  await sendLog('🔴 VELTRIX signal bot stopped');
  console.log('VELTRIX stopped gracefully');
}

function sleep(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}

main().catch(err => {
  console.error('FATAL:', err);
  process.exit(1);
});
