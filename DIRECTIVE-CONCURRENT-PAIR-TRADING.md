# DIRECTIVE: Complete System Overhaul — Independent Trading Per Pair

**IMPORTANT: Merge master first** — this repo's main branch has the latest code.

## Repository
`github.com/Shilohsos/iqbot-v4`
PM2 process: `iqbot-v4-signals` (currently stopped after Wizard's revert)
Working directory: `/root/iqbot-v4` on Contabo VPS
Bot token, channel ID, IQ SSID all set in `.env`

## Current State
Claude already made v1 fixes (removed dynamic import, proper SDK types, fixed `expirationTimes.sort()` mutation, improved Stochastic to use real high/low). Those are good.

But the architecture is fundamentally wrong. Read ALL source files before coding.

## 👑 Master's Requirements

### 1. ALL Pairs Trade Independently — NO "Pick Best"
The bot must NOT scan all pairs and pick one. Instead, **each pair** must independently:
- Scan for signals on its own schedule
- Execute its own trades
- Run its own martingale chain
- Report its own results

Example: EURUSD-OTC might trade at 10:30, GBPUSD-OTC at 10:35, EURJPY-OTC at 10:40 — all running concurrently.

### 2. Signal Template (keep this format)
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

### 3. Trade Execution Flow (per pair, independently)
- Signal fires → send to channel with entry time = now + 5min prep
- At entry time → auto-execute trade via Quadcode SDK BlitzOptions (5min expiry)
- Wait for result → report to channel
- If WIN → done (for this pair)
- If LOSS → martingale Level 2 (2.5x) → report → if loss → Level 3 (6x) → report
- Session summary sent at end

### 4. Account
- Demo balance (BALANCE_TYPE=demo), base amount $1
- IQ SSID is in `.env`
- Analysis uses 60-second candles for all pairs

## Known Issues to Fix

### 🐛 Architecture: Single-pair blocking loop
**File: `src/index.ts`** — The main loop is:
```
while (running) {
  signal = scanForSignal()  // finds FIRST pair above threshold
  sendSignal(signal)
  runTradeSession(signal)   // blocks for ~20 minutes
  cooldown
}
```
This means only ONE pair can trade at a time. EURUSD always wins because it's first in the list.

**Fix:** Redesign to support concurrent pair sessions. Each pair should have its own state machine (signal check → prep → trade → martingale). The Telegram sendMessage calls are fine from multiple contexts in Node.js (event loop handles it).

### 🐛 Martingale level timing bug
**File: `src/index.ts` line 98:**
```
const waitMs = msUntil(session.levelTimes[level - 1]);
```
Uses `level - 1` instead of `level`. Level 2 waits for Level 1's scheduled time (already passed) instead of its own time. Correct is `session.levelTimes[level]`.

### 🐛 Confidence formula too strict
**File: `src/analysis.ts` line 81:**
```
const confidence = Math.round((Math.max(bullScore, bearScore) / INDICATOR_COUNT) * 100);
```
With INDICATOR_COUNT=3, if only 1 of 3 indicators votes directionally → 33% confidence. Need 2/3 to hit 60% threshold. Master wants more signals, not fewer. Consider alternative formulas, e.g.:
- `max / (bullScore + bearScore) * 100` (original — ignores neutral)
- Or reduce INDICATOR_COUNT to only count indicators that actually gave a directional vote
- Or reduce minConfidence threshold

### 🐛 Hardcoded WAT timezone
**File: `src/config.ts` line 35:** `timezoneOffset: 1` is hardcoded. Should be from .env.

### 🐛 No persistent state
If the bot restarts (PM2 crash, deploy, etc.) during a trade session, all pending trades are lost. The signal was already sent to the channel but the trade never executes. Consider:
- A simple JSON state file that records pending sessions
- On restart, check for unfinished sessions and resume them
- Or at minimum, log a warning message to the channel on startup

## How SDK Works (for reference)
```ts
import { ClientSdk, SsidAuthMethod, BlitzOptionsDirection, BalanceType } from '@quadcode-tech/client-sdk-js';

// Connection (already works in sdk.ts)
const sdk = await ClientSdk.create(WS_URL, PLATFORM_ID, new SsidAuthMethod(SSID), { host });

// Get candle data (already works)
const candles = await sdk.candles();
const data = await candles.getCandles(activeId, 60, { count: 35 });

// Execute trade (Claude fixed this)
const blitzOptions = await sdk.blitzOptions();
const option = await blitzOptions.buy(active, dir, expirySec, amount, balance);
const positions = await sdk.positions();
// ... waitForResult as implemented in trade.ts

// Cleanup
await sdk.shutdown();
```

## Files to Modify

| File | What to do |
|------|------------|
| `src/index.ts` | **Rewrite** — concurrent per-pair state machines |
| `src/analysis.ts` | **Fix** confidence formula — make signals easier to trigger |
| `src/trade.ts` | Keep as-is (Claude fixed this) |
| `src/telegram.ts` | Keep as-is (template is correct) |
| `src/config.ts` | **Fix** — move timezoneOffset to ENV var |
| `src/sdk.ts` | Keep as-is |
| `.env` | **Update** — add TIMEZONE_OFFSET=1 |

## Success Criteria
- [ ] Bot generates signals for ALL 7 pairs, not just EURUSD-OTC
- [ ] Multiple pairs can trade concurrently
- [ ] Martingale timing is correct (Level 2 at entry+5min, Level 3 at entry+10min)
- [ ] Confidence formula produces signals regularly
- [ ] Bot recovers gracefully if restarted mid-session (notify channel)
- [ ] All signals delivered to Telegram channel with correct format
- [ ] No "pick best" logic — each pair trades independently

## Deployment
After your PR is merged to main:
```bash
cd /root/iqbot-v4
git pull
pm2 restart iqbot-v4-signals
```
