# DIRECTIVE V5 — Time-Based Sessions + BUY/SELL

## IMPORTANT: Merge master first
Check out master, merge latest master into your working branch, then implement.

## 1. What changes (summary)

1. **Revert from CALL/PUT to BUY/SELL** in signal and result messages
2. **3 time windows** with different trade durations and matching analysis timeframes
3. **No signals outside active session hours** — bot sleeps until next session start
4. **Gate interval = trade duration** (5m/3m/1m depending on session)

## 2. Session definitions (WAT = UTC+1)

| Session     | Hours (WAT) | Trade expiry | Candle timeframe | Gate interval |
|-------------|-------------|--------------|-----------------|---------------|
| 🌅 Morning  | 06:00–11:00 | 300s (5 min) | 300s (5m)       | 300s          |
| ☀️ Afternoon| 13:00–17:00 | 180s (3 min) | 120s (2m) ⚡️    | 180s          |
| 🌙 Evening  | 19:00–23:00 | 60s  (1 min) | 60s  (1m)       | 60s           |

Outside these hours → no scanning. Sleep until next session start.

## 3. Detailed changes per file

### A) `config.ts`
- **Remove** `candleTimeframeSec` and `candleCount` from the flat CONFIG
- **Add** a `SESSIONS` object or array:
```typescript
export interface SessionConfig {
  name: string;
  startHour: number;   // WAT
  endHour: number;     // WAT (exclusive)
  expirySec: number;
  candleTimeframeSec: number;
  candleCount: number;
}

export const SESSIONS: SessionConfig[] = [
  { name: 'morning',   startHour: 6,  endHour: 11, expirySec: 300, candleTimeframeSec: 300, candleCount: 35 },
  { name: 'afternoon', startHour: 13, endHour: 17, expirySec: 180, candleTimeframeSec: 180, candleCount: 35 },
  { name: 'evening',   startHour: 19, endHour: 23, expirySec: 60,  candleTimeframeSec: 60,  candleCount: 35 },
];
```
- Keep `gateWindowMs` as a fallback default (300000) but the active session's expiry will override it dynamically
- Keep `timezoneOffset` (already present, used for WAT calculation)

### B) `index.ts`

**Add** two helper functions:

```typescript
function getActiveSession(): SessionConfig | null {
  const now = new Date();
  const hour = (now.getUTCHours() + CONFIG.timezoneOffset) % 24;
  return SESSIONS.find(s => hour >= s.startHour && hour < s.endHour) ?? null;
}

function msUntilNextSession(): number {
  const now = new Date();
  const currentHour = (now.getUTCHours() + CONFIG.timezoneOffset) % 24;
  const currentMinutes = currentHour * 60 + now.getUTCMinutes();
  // Find next session start
  let earliest = Infinity;
  for (const s of SESSIONS) {
    const sessionStartMinutes = s.startHour * 60;
    if (sessionStartMinutes > currentMinutes) {
      earliest = Math.min(earliest, sessionStartMinutes - currentMinutes);
    }
  }
  // If no session tomorrow, wrap to first session tomorrow
  if (earliest === Infinity) {
    const firstSession = SESSIONS.reduce((a, b) => a.startHour < b.startHour ? a : b);
    earliest = (24 * 60 - currentMinutes) + firstSession.startHour * 60;
  }
  return earliest * 60 * 1000;
}
```

**In `scanBestSignal()`:**
- Accept `session: SessionConfig` as parameter
- Use `session.candleTimeframeSec` instead of `CONFIG.candleTimeframeSec`
- Use `session.candleCount` instead of `CONFIG.candleCount`
- Use `session.expirySec` instead of `CONFIG.expirySec`

**In `main()` main gate loop:**

```typescript
async function main(): Promise<void> {
  // ... initTelegram, sendLog, console.log ...

  while (running) {
    const session = getActiveSession();

    if (!session) {
      const untilNext = msUntilNextSession();
      const mins = Math.round(untilNext / 60000);
      console.log(`[gate] Outside session hours. Next session in ${mins}min`);
      if (untilNext > 0) await sleep(untilNext);
      continue;
    }

    const windowStart = Date.now();
    const signal = await scanBestSignal(session);

    if (signal) {
      const sent = await sendSignal(signal, session);
      if (sent) {
        runMonitorSession(signal, session).catch(err =>
          console.error(`[${signal.pair}] Monitor error:`, err)
        );
      }
    }

    if (running) {
      const elapsed = Date.now() - windowStart;
      const remaining = Math.max(0, session.expirySec * 1000 - elapsed);
      console.log(`[gate] ${session.name} — Next scan in ${Math.round(remaining / 1000)}s`);
      await sleep(remaining);
    }
  }
}
```

**In `runMonitorSession()`:**
- Accept `session: SessionConfig` parameter
- Use `session.expirySec / 60` for the expiry minute calculations instead of `CONFIG.expirySec / 60`
- Currently line 152 uses `CONFIG.expirySec / 60` — replace with `session.expirySec / 60`

### C) `telegram.ts`

**Revert BUY/SELL terminology:**
```typescript
// Change line 31:
const dirLabel = session.direction === 'call' ? 'BUY' : 'SELL';
```

**Update signal template to show session info** — change `⏳ ${expiryMin}m` to `⏳ ${expiryMin}m ${session.name}`:
```typescript
const expiryMin = session.expirySec / 60;
// ...
`⏳ ${expiryMin}m ${session.name} | 🎯 ${session.confidence}`,
```

**Accept session parameter in `sendSignal()` and `sendSummary()`:**
- `sendSignal(session: TradeSession, sessionCfg: SessionConfig): Promise<boolean>`
- `sendSummary(...)` — no change needed, uses the direction string passed in

**In `sendSummary()`, change direction display:**
- Instead of `session.direction.toUpperCase()` producing CALL/PUT
- The `direction` parameter is already passed as a string — change the `sendSummary` call in `index.ts`:
  ```typescript
  await sendSummary(pair, direction === 'call' ? 'BUY' : 'SELL', winnerName, levelsPlayed);
  ```

### D) `analysis.ts` — No changes needed

The `analyze()` function works on any candle array regardless of timeframe. Only the candle data passed to it changes.

## 4. .env — No changes needed

`TIMEZONE_OFFSET=1` is already set and used.
`GATE_WINDOW_MS` in .env can stay as fallback but the active session now overrides it.

## 5. Edge cases

- **11:00–13:00** and **17:00–19:00** and **23:00–06:00**: no session active → bot sleeps until next session
- **DST / timezone**: `TIMEZONE_OFFSET` is static (=1 for WAT). If Nigeria ever observes DST, update .env
- **Candle count**: 35 candles at each timeframe. 1m×35=35min, 3m×35=105min, 5m×35=175min — all reasonable history
- **Gate clock resets**: after each scan, the gate uses session expiry as interval. A morning scan at 06:02 sleeps 5min, next scan at 06:07, etc.

## 6. Verification

1. `npm run build` passes with no TS errors
2. PM2 restart works: `pm2 restart iqbot-v4-signals`
3. Logs show correct session active + correct candle timeframe
4. Signal messages show BUY/SELL (not CALL/PUT)
5. No signals sent outside 06-11, 13-17, 19-23
