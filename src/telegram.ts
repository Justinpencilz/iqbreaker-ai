import { Telegraf } from 'telegraf';
import { CONFIG } from './config.js';

export interface TradeSession {
  pair: string;
  direction: 'call' | 'put';
  confidence: number;
  entryTime: Date;
  levelTimes: Date[];
}

export interface LevelResult {
  level: number;
  status: 'WIN' | 'LOSS' | 'ERROR';
}

let bot: Telegraf | null = null;

export function initTelegram(): void {
  bot = new Telegraf(CONFIG.botToken);
}

/** Format a Date to "hh:mm am/pm WAT" */
function formatTime(d: Date): string {
  const local = new Date(d.getTime() + CONFIG.timezoneOffset * 60 * 60 * 1000);
  const hours = local.getUTCHours();
  const mins = local.getUTCMinutes();
  const ampm = hours >= 12 ? 'pm' : 'am';
  const h12 = hours % 12 || 12;
  const mStr = mins.toString().padStart(2, '0');
  return `${h12}:${mStr} ${ampm} WAT`;
}

/** Send the initial signal to the channel */
export async function sendSignal(session: TradeSession): Promise<boolean> {
  if (!bot) return false;

  const dirLabel = session.direction === 'call' ? 'BUY' : 'SELL';
  const dirEmoji = session.direction === 'call' ? '🟩' : '🟥';
  const expiryMin = CONFIG.expirySec / 60;
  const entryStr = formatTime(session.entryTime);
  const martingaleLines = session.levelTimes.map((t, i) =>
    `• Level ${i + 1} → ${formatTime(t)}`
  );

  const lines = [
    '🔔 NEW SIGNAL',
    '',
    `🎫 ${session.pair}`,
    `⏳ ${expiryMin}m | 🎯 ${session.confidence}`,
    '',
    `➡️ Entry: ${entryStr}`,
    `📊 ${dirLabel} ${dirEmoji}`,
    '',
    '↪️ Martingale:',
    ...martingaleLines,
  ];

  try {
    await bot.telegram.sendMessage(CONFIG.channelId, lines.join('\n'));
    return true;
  } catch (err) {
    console.error('[telegram] sendSignal failed:', err);
    return false;
  }
}

/** Send a level result — WIN/LOSS only, no amounts */
export async function sendResult(
  pair: string,
  level: number,
  status: 'WIN' | 'LOSS' | 'ERROR',
  direction: string,
): Promise<void> {
  if (!bot) return;
  const emoji = status === 'WIN' ? '✅' : status === 'LOSS' ? '❌' : '⚠️';
  const line = `${emoji} Level ${level} — ${pair} ${direction} — ${status}`;
  try {
    await bot.telegram.sendMessage(CONFIG.channelId, line);
  } catch { /* silent */ }
}

/** Send final session summary — no PnL */
export async function sendSummary(
  pair: string,
  direction: string,
  results: LevelResult[],
): Promise<void> {
  if (!bot) return;

  const wins = results.filter(r => r.status === 'WIN').length;
  const losses = results.filter(r => r.status === 'LOSS').length;
  const outcome = wins > 0 ? '✅ PROFIT' : '❌ LOSS';

  const lines = [
    `📊 ${pair} ${direction} — SESSION RESULT`,
    '',
    `Wins: ${wins} | Losses: ${losses}`,
    '',
    outcome,
  ];

  try {
    await bot.telegram.sendMessage(CONFIG.channelId, lines.join('\n'));
  } catch { /* silent */ }
}

export async function sendLog(message: string): Promise<void> {
  if (!bot) return;
  try {
    await bot.telegram.sendMessage(CONFIG.channelId, `ℹ️ ${message}`);
  } catch { /* silent */ }
}
