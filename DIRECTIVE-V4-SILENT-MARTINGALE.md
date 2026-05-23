# DIRECTIVE V4: Silent Martingale — Only Final Result

**IMPORTANT: Merge master first** — `github.com/Shilohsos/iqbot-v4`, branch `main`
PM2: `iqbot-v4-signals` (currently running, will restart after merge)

## What Master Wants

### 🎯 ONE RULE: Only Final Result, No Intermediate Updates

**Current (broken) behavior:**
```
Signal sent
❌ EURUSD-OTC CALL — initial trade lost       ← DON'T WANT THIS
❌ EURUSD-OTC CALL — martingale 1 lost         ← DON'T WANT THIS
✅ EURUSD-OTC CALL — Won on martingale 2        ← WANT THIS (or LOST if all fail)
📊 Session summary                               ← DON'T WANT THIS SEPARATELY
```

**Desired behavior:**
```
Signal sent → [silence]
... bot monitors all levels silently ...
→ Only ONE message at the end:
   ✅ EURUSD-OTC CALL — Won on martingale 2
   OR
   ❌ EURUSD-OTC CALL — LOST (3 levels)
```

That's it. One message per session. Never two.

### When to send:
- **Signal sent:** Never send separate result messages per level
- **Initial trade WON:** Send ONE message: `✅ EURUSD-OTC CALL — WON`
- **Initial trade LOST → martingale 1 WON:** Send ONE message: `✅ EURUSD-OTC CALL — Won on martingale 1`
- **All levels LOST:** Send ONE message: `❌ EURUSD-OTC CALL — LOST (3 levels)`

### What this means for code:

**In `src/index.ts` — `runMonitorSession()`:**
- Remove `sendResult()` calls from inside the loop
- After the loop, send ONE message based on final outcome:
  - Find the winning level (if any)
  - Send single line: `✅ PAIR DIR — Won on ${name}` or `❌ PAIR DIR — LOST (X levels)`

**In `src/telegram.ts`:**
- `sendResult()` → DELETE entirely (no per-level results needed)
- `sendSummary()` → REWRITE to produce the single final line (merge result + summary into one)
- `sendSignal()` → keep as-is (clean format)

## Template Output

### Final WIN message:
```
✅ EURUSD-OTC CALL — WON
```
or if won on martingale:
```
✅ EURUSD-OTC CALL — Won on martingale 1
```

### Final LOSS message:
```
❌ EURUSD-OTC CALL — LOST (3 levels)
```

No emojis before the pair name in the result. Clean, concise, one line.

## Files to Modify

| File | Change |
|------|--------|
| `src/index.ts` | Remove `sendResult()` calls from loop. After loop, call ONE `sendResult()` with final outcome |
| `src/telegram.ts` | Delete `sendResult()` function. Rewrite `sendSummary()` as the single final message sender. Remove `LevelResult` type |
| `src/analysis.ts` | Keep as-is — no changes |

## Success Criteria
- [ ] Signal sent → one final outcome message only
- [ ] No "initial trade lost" / "martingale 1 lost" intermediate messages
- [ ] No "Session Result" table
- [ ] Multiple martingale levels monitored silently
- [ ] Only wins or total loss reported at the end
