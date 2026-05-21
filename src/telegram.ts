import { Telegraf } from 'telegraf';
import { CONFIG } from './config.js';

export interface TradeSession {
  pair: string;
  direction: 'call' | 'put';
  confidence: number;
  entryTime: Date;
  /** Two martingale fire times shown in the signal */
  martingaleTimes: [Date, Date];
}

export interface LevelResult {
  name: string; // 'initial trade' | 'martingale 1' | 'martingale 2'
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

/** Send the initial signal */
export async function sendSignal(session: TradeSession): Promise<boolean> {
  if (!bot) return false;

  const dirLabel = session.direction === 'call' ? 'BUY' : 'SELL';
  const dirEmoji = session.direction === 'call' ? '🟩' : '🟥';
  const expiryMin = CONFIG.expirySec / 60;

  const lines = [
    '🔔 NEW SIGNAL',
    '',
    `🎫 ${session.pair}`,
    `⏳ ${expiryMin}m | 🎯 ${session.confidence}`,
    '',
    `➡️ Entry: ${formatTime(session.entryTime)}`,
    `📊 ${dirLabel} ${dirEmoji}`,
    '',
    '↪️ If loss:',
    `• Martingale 1 → ${formatTime(session.martingaleTimes[0])}`,
    `• Martingale 2 → ${formatTime(session.martingaleTimes[1])}`,
  ];

  try {
    await bot.telegram.sendMessage(CONFIG.channelId, lines.join('\n'));
    return true;
  } catch (err) {
    console.error('[telegram] sendSignal failed:', err);
    return false;
  }
}

/** Send a single level result */
export async function sendResult(
  pair: string,
  levelName: string,
  status: 'WIN' | 'LOSS' | 'ERROR',
  direction: string,
): Promise<void> {
  if (!bot) return;
  const emoji = status === 'WIN' ? '✅' : status === 'LOSS' ? '❌' : '⚠️';
  const outcome = status === 'WIN' ? 'WON' : status === 'LOSS' ? 'lost' : 'ERROR';
  const line = `${emoji} ${pair} ${direction} — ${levelName} ${outcome}`;
  try {
    await bot.telegram.sendMessage(CONFIG.channelId, line);
  } catch { /* silent */ }
}

/** Send single-line session summary */
export async function sendSummary(
  pair: string,
  direction: string,
  results: LevelResult[],
): Promise<void> {
  if (!bot) return;

  const winner = results.find(r => r.status === 'WIN');
  const line = winner
    ? `✅ ${pair} ${direction} — WON on ${winner.name}`
    : `❌ ${pair} ${direction} — LOST (all levels)`;

  try {
    await bot.telegram.sendMessage(CONFIG.channelId, line);
  } catch { /* silent */ }
}

export async function sendLog(message: string): Promise<void> {
  if (!bot) return;
  try {
    await bot.telegram.sendMessage(CONFIG.channelId, `ℹ️ ${message}`);
  } catch { /* silent */ }
}
