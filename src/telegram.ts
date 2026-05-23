import { Telegraf } from 'telegraf';
import { CONFIG, type SessionConfig } from './config.js';

export interface TradeSession {
  pair: string;
  direction: 'call' | 'put';
  confidence: number;
  entryTime: Date;
  martingaleTimes: [Date, Date];
}

let bot: Telegraf | null = null;

export function initTelegram(): void {
  bot = new Telegraf(CONFIG.botToken);
}

function formatTime(d: Date): string {
  const local = new Date(d.getTime() + CONFIG.timezoneOffset * 60 * 60 * 1000);
  const hours = local.getUTCHours();
  const mins = local.getUTCMinutes();
  const ampm = hours >= 12 ? 'pm' : 'am';
  const h12 = hours % 12 || 12;
  const mStr = mins.toString().padStart(2, '0');
  return `${h12}:${mStr} ${ampm} WAT`;
}

export async function sendSignal(session: TradeSession, sessionCfg: SessionConfig): Promise<boolean> {
  if (!bot) return false;

  const dirLabel = session.direction === 'call' ? 'BUY' : 'SELL';
  const dirEmoji = session.direction === 'call' ? '🟩' : '🟥';
  const expiryMin = sessionCfg.expirySec / 60;

  const lines = [
    '🔔 NEW SIGNAL',
    '',
    `🎫 ${session.pair}`,
    `⏳ ${expiryMin}m ${sessionCfg.name} | 🎯 ${session.confidence}`,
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

export async function sendSummary(
  pair: string,
  direction: string,
  winnerName: string | null,
  levelsPlayed: number,
): Promise<void> {
  if (!bot) return;

  const line = winnerName === null
    ? `❌ ${pair} ${direction} — LOST (${levelsPlayed} levels)`
    : winnerName === 'initial trade'
      ? `✅ ${pair} ${direction} — WON`
      : `✅ ${pair} ${direction} — Won on ${winnerName}`;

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
