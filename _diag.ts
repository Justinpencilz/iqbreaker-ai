import 'dotenv/config';
import { createSdk, getCandles, resolveActive } from './src/sdk.js';
import { analyze } from './src/analysis.js';

const config = {
  watchedPairs: (process.env.WATCHED_PAIRS || 'EURUSD-OTC,GBPUSD-OTC,EURJPY-OTC,GBPJPY-OTC,USDCAD-OTC,AUDUSD-OTC,EURGBP-OTC').split(',').map(s => s.trim()),
  candleCount: 35,
  candleTimeframeSec: 60,
  minConfidence: parseInt(process.env.MIN_CONFIDENCE || '60', 10),
};

async function main() {
  const sdk = await createSdk();
  try {
    for (const pair of config.watchedPairs) {
      const active = await resolveActive(sdk, pair);
      if (!active) { console.log(`${pair}: ❌ NOT FOUND in turboOptions`); continue; }

      const candles = await getCandles(sdk, active.id, config.candleTimeframeSec, config.candleCount);
      if (candles.length < 30) { console.log(`${pair}: ⚠️ only ${candles.length} candles`); continue; }

      const closes = candles.map((c: any) => c.close);
      const result = analyze(closes);
      if (!result) { console.log(`${pair}: ❌ no clear signal`); continue; }

      const flag = result.confidence >= config.minConfidence ? '✅' : '⏬';
      console.log(`${pair}: ${result.direction} @ ${result.confidence}% ${flag} — ${result.details.join(', ')}`);
    }
  } finally {
    await sdk.shutdown();
  }
}

main().catch(e => { console.error(e); process.exit(1); });
