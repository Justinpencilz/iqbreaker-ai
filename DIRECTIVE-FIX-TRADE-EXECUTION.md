# DIRECTIVE: Fix Trade Execution in VELTRIX Signal Bot

## Project
`github.com/Shilohsos/iqbot-v4` — TypeScript, `@quadcode-tech/client-sdk-js`, Telegraf

**IMPORTANT: Merge master first** — this repo's master has the latest code.

## What's Built

A signal bot that:
1. Scans 7 OTC pairs every ~30s using **turboOptions.getActives()** for analysis
2. Runs 3 indicators (RSI, EMA crossover, Stochastic) on 60s candles
3. When confidence >= 60%, sends signal to Telegram channel
4. Waits 5 min prep time, then **auto-executes the trade** via Quadcode SDK
5. Tracks result, runs martingale (3 levels), reports to channel

## The Bug

The trade execution in `src/trade.ts` returns ERROR immediately. No trade is placed.

**Suspected root cause:** The SDK's `createSdk()` import is dynamic (`await import('@quadcode-tech/client-sdk-js')`) inside `src/sdk.ts`. When the bot runs via `tsx`, this might fail or load wrong module.

**Code structure:**
- `src/sdk.ts` — `createSdk()` dynamically imports SDK and creates `ClientSdk` with SSID auth
- `src/trade.ts` — `executeTrade()` calls `createSdk()`, then uses blitzOptions to buy options
- `src/index.ts` — orchestrates the flow

## What Needs Fixing

1. **Make trade execution work** — diagnose and fix the dynamic import or direct import of Quadcode SDK
2. **Test with `tsx src/index.ts`** to verify trades actually go through
3. **The `.env` has live IQ Option creds** — use the demo balance (BALANCE_TYPE=demo), base amount $1

## Existing Built-in Indicators (keep as-is)
- `src/analysis.ts` — RSI(14), EMA crossover(9/21), Stochastic(14,3,3)
- Works fine — signals are generated and sent to Telegram correctly

## Signal Template (keep as-is)
Bot sends to channel ID `-1003759037091` with bot token in `.env`:
```
🔔 NEW SIGNAL
🎫 EURUSD-OTC
⏳ 5m | 🎯 67
➡️ Entry: 10:44 pm WAT
📊 BUY 🟩
↪️ Martingale:
• Level 1 → 10:49 pm WAT
• Level 2 → 10:54 pm WAT
• Level 3 → 10:59 pm WAT
```

## PM2
Process name: `iqbot-v4-signals`
To restart after fix: `pm2 restart iqbot-v4-signals`
