# DIRECTIVE: Full Audit & Optimization — V3.1

**IMPORTANT: Merge master first** — `github.com/Shilohsos/iqbot-v4`, branch `main`
PM2: `iqbot-v4-signals` (currently stopped)

## 🔍 Audit Results

### 🐛 BUG 1: Level numbering mismatch (CRITICAL)
Signal shows 3 martingale levels. Monitoring uses 3 levels where L1 = main trade, L2/L3 = martingale. They're **off by one**.

```
Signal template:                     Monitoring:
• Level 1 → 10:15 (martingale)      L1: entry=10:10 (main trade)
• Level 2 → 10:20 (martingale)      L2: entry=10:15 (1st martingale)
• Level 3 → 10:25 (martingale)      L3: entry=10:20 (2nd martingale)
```

When bot reports `✅ Level 1 WIN` — it's reporting the MAIN TRADE, not the first martingale. Signal says Level 1 is at 10:15 but win is reported for Level 1 at 10:10. This is why Master says "some pairs do not follow rules."

**Fix:** Make monitoring L1 = session.entryTime (main trade), but report it as "INITIAL TRADE" not "Level 1". Then L2 = "Martingale 1", L3 = "Martingale 2". Or: change signal template to show only 2 martingale levels (since initial trade is not a martingale level).

### 🐛 BUG 2: Ugly session result templates
Master explicitly called current `sendSummary()` output "bullshit":
```
📊 EURUSD-OTC CALL — SESSION RESULT
Wins: 1 | Losses: 1
✅ PROFIT
```

**Fix:** Simplify to one clean line per session:
```
✅ EURUSD-OTC CALL — WON on Level 1
```
or if lost all levels:
```
❌ EURUSD-OTC CALL — LOST (3 levels)
```

### 🐛 BUG 3: Level result template needs polish
Current:
```
✅ Level 1 — EURUSD-OTC BUY — WIN
```

**Fix:** Cleaner format:
```
✅ EURUSD-OTC BUY — Level 1 WON
```
or for martingale:
```
❌ EURUSD-OTC BUY — Level 1 lost → martingale
```

### 📊 DATA: Which pairs actually produce signals?
Analysis of 560+ scans:

| Pair | Signal Rate | Recommendation |
|------|------------|----------------|
| USDCAD-OTC | **48%** | ✅ Keep |
| EURJPY-OTC | **25%** | ✅ Keep |
| EURUSD-OTC | **24%** | ✅ Keep |
| EURGBP-OTC | **22%** | ✅ Keep |
| GBPJPY-OTC | **21%** | ✅ Keep |
| AUDUSD-OTC | **20%** | ❌ Cut — marginal |
| GBPUSD-OTC | **15%** | ❌ Cut — worst performer |

**Master wants 5 pairs → drop AUDUSD-OTC and GBPUSD-OTC.**

## 🎨 New Template Design

### Signal (unchanged — keep format):
```
🔔 NEW SIGNAL

🎫 EURUSD-OTC
⏳ 5m | 🎯 67

➡️ Entry: 10:10 am WAT
📊 BUY 🟩

↪️ If loss:
• Martingale 1 → 10:15 am WAT
• Martingale 2 → 10:20 am WAT
```

**Key change:** Rename "Level 1/2/3" to "Martingale 1/2" so there's no confusion. Only 2 martingale levels shown (main trade is not a martingale level).

### Level Result (NEW):
```
✅ EURUSD-OTC BUY — initial trade WON
```
or:
```
❌ EURUSD-OTC BUY — initial trade lost
✅ EURUSD-OTC BUY — martingale 1 WON
```

### Session Summary (NEW — single line):
```
✅ EURUSD-OTC BUY — WON on martingale 1
```
or:
```
❌ EURUSD-OTC BUY — LOST (all levels)
```

## 📝 Required Changes

### `src/index.ts`
1. **Rename levelTimes → martingaleTimes** in TradeSession (2 levels, not 3)
2. **Restructure monitoring levels:**
   - Level 0: Initial trade (entry = session.entryTime, expiry = martingaleTimes[0])
   - Level 1: Martingale 1 (entry = martingaleTimes[0], expiry = martingaleTimes[1])
   - Level 2: Martingale 2 (entry = martingaleTimes[1], expiry = martingaleTimes[2])
3. **Report naming:** "initial trade" / "martingale 1" / "martingale 2"
4. **Scan only 5 pairs** — update `.env` to drop GBPUSD-OTC and AUDUSD-OTC

### `src/telegram.ts`
1. **Update `sendSignal()`** — show 2 martingale levels, rename to "Martingale 1/2"
2. **Update `sendResult()`** — cleaner format with proper level names
3. **Rewrite `sendSummary()`** — single-line summary, which level won
4. **Delete "PROFIT/LOSS/BREAK EVEN"** wording entirely

### `src/analysis.ts`
Keep current strict thresholds (working fine — produces quality over quantity).

### `.env`
Change `WATCHED_PAIRS` to 5 pairs:
```
WATCHED_PAIRS=EURUSD-OTC,GBPJPY-OTC,EURJPY-OTC,USDCAD-OTC,EURGBP-OTC
```

## Additional Optimization Notes
- `fetchPrice()` opens a new SDK connection per call. A 3-level session opens 6 SDK connections (each 60-194s). Consider caching the connection during monitoring sessions. **(Medium priority — can do later)**
- 75-85% of scans produce "no signal" — this is OK for quality but consider reducing scan frequency to every 10 min instead of 5 min to save connection overhead. **(Low priority)**

## Success Criteria
- [ ] 5 pairs only in .env
- [ ] Signal template says "Martingale 1/2" not "Level 1/2/3"
- [ ] Initial trade reported separately from martingale levels
- [ ] Session summary is one clean line: "✅ PAIR DIR — WON on X" or "❌ PAIR DIR — LOST"
- [ ] No "SESSION RESULT", "Wins:", "Losses:", "PROFIT" wording
- [ ] Level numbering consistent between signal and monitoring
