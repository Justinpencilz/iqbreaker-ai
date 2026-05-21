# DIRECTIVE: V3 — Signal-Only Bot with Gate & Monitoring

**IMPORTANT: Merge master first** — main branch has Claude's v2 concurrent-pair architecture.

## Project
`github.com/Shilohsos/iqbot-v4` — PM2: `iqbot-v4-signals` (currently stopped)
All deps installed, `.env` configured, SDK working.

## Three Major Changes

### 1. ⛔ Remove Auto-Trading — Monitoring Only
The bot must NOT execute real trades via the SDK. Instead:
- At **entry time**, capture the real-time price from IQ Option
- At **expiry time**, check if the price moved in the predicted direction
- If it moved correctly → report WIN
- If it moved wrong → report LOSS → trigger martingale monitoring

**How to determine win/loss:**
```
entryTime = signal time + 5min prep
At entryTime: fetch 1-min candle to get open price → entryPrice
At expiryTime (entryTime + 5min): fetch latest close price → exitPrice

For CALL/BUY:  exitPrice > entryPrice  = WIN,  else LOSS
For PUT/SELL:  exitPrice < entryPrice  = WIN,  else LOSS
```

**Remove:**
- `src/trade.ts` — entire file, no longer needed
- `executeTrade()` calls from index.ts

**Keep but repurpose:**
- The 5-min prep time
- Martingale chain (3 levels)
- Result reporting to channel

### 2. 🚦 Gate: Max 1 Signal Per 5-Minute Window
- Scan ALL 7 pairs every 5 minutes
- Pick the **highest confidence** signal
- Send ONLY that one signal
- Wait 5 minutes before sending another
- Other pairs wait for their turn

This replaces the current "all pairs run independently" architecture. Each pair still has its own analysis cycle, but the OUTPUT is gated — only 1 signal per 5 min hits the channel.

### 3. 📊 Stricter Indicators
Signals are getting too many losses. Tighten the analysis.

**In `src/analysis.ts`:**
- RSI thresholds: require more extreme values
  - Overbought → RSI > 75 (was 70)
  - Oversold → RSI < 25 (was 30)
  - Bullish: RSI > 55 (was 50)
  - Bearish: RSI < 45 (was 50)
- EMA: keep crossover but require greater separation
  - Add EMA separation check: `|ema9 - ema21| / ema21 > 0.001` (0.1% minimum spread)
- Stochastic: keep as-is (already uses real high/low)

Alternatively: require ALL 3 indicators to agree (100% confidence) before signaling. Master wants quality over quantity.

### 4. 🎨 New Martingale Report Templates
No PnL displayed. Just win/loss status.

**Signal template (keep):**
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

**NEW — Level result (no PnL):**
```
✅ Level 1 — EURUSD-OTC BUY — WIN

or

❌ Level 1 — EURUSD-OTC BUY — LOSS
```

**NEW — Session summary (no PnL):**
```
📊 EURUSD-OTC BUY — SESSION RESULT

Wins: 2 | Losses: 1

✅ PROFIT
```

### 5. 🗑️ Clean Up
- Delete `src/trade.ts` — no auto-trading
- Delete `src/state.ts` — no persistent state needed (monitoring is synchronous)
- Remove unused SDK imports related to trading
- `.sessions.json` should be in `.gitignore`

## Files to Modify

| File | Changes |
|------|---------|
| `src/index.ts` | **Rewrite** — gate system (1 signal/5min), monitoring flow, remove trade execution |
| `src/analysis.ts` | **Update** — stricter RSI thresholds, add EMA spread check |
| `src/telegram.ts` | **Update** — result templates without PnL |
| `src/trade.ts` | **Delete** — not needed |
| `src/state.ts` | **Delete** — not needed |
| `.gitignore` | Add `.sessions.json` |

## What Monitor Flow Looks Like

```
T+0min:     Scan all 7 pairs → pick best → send signal with entry=T+5
T+5min:     Entry time → fetch current price → store entryPrice
T+10min:    Expiry → fetch current price → compare to entryPrice
            → WIN? Report ✅ L1 WIN, session done
            → LOSS? Report ❌ L1 LOSS, start monitoring martingale L2
T+15min:    Martingale L2 entry → fetch price → store
T+20min:    L2 expiry → compare → WIN/LOSS → report
            → Loss? Trigger L3
T+25min:    L3 entry → fetch → store
T+30min:    L3 expiry → compare → report → session summary
```

**Price fetching:** Use `sdk.candles().getCandles(activeId, 60, { count: 1 })` to get the latest 1-min candle. The close price of the most recent complete candle ≈ current price.

## Success Criteria
- [ ] Max 1 signal per 5 minutes in the Telegram channel
- [ ] No real trades executed on IQ Option
- [ ] Win/loss determined by price movement monitoring
- [ ] Martingale chain monitors 3 levels on loss
- [ ] Reports show WIN/LOSS only — no $ amounts or PnL
- [ ] Only highest-confidence signal passes the gate each window
- [ ] Stricter indicators produce fewer but higher quality signals
