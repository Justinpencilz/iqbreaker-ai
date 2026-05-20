import { Telegraf } from 'telegraf';
import { CONFIG } from './config.js';

export interface SignalPayload {
  pair: string;
  direction: 'call' | 'put';
  confidence: number;
  expirySec: number;
  details: string[];
}

let bot: Telegraf | null = null;

export function initTelegram(): void {
  bot = new Telegraf(CONFIG.botToken);
}

/**
 * Format and send a signal to the Telegram channel.
 * Returns true on success, false on failure.
 */
export async function sendSignal(signal: SignalPayload): Promise<boolean> {
  if (!bot) return false;

  const dirEmoji = signal.direction === 'call' ? '🟢' : '🟥';
  const dirLabel = signal.direction === 'call' ? 'BUY' : 'SELL';
  const expiryLabel = signal.expirySec <= 60 ? '1 minute' : `${signal.expirySec / 60} minutes`;
  const now = new Date();
  const entryTime = now.toLocaleTimeString('en-US', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  });

  const lines = [
    '📡 VELTRIX AI SPECIAL SIGNAL',
    '',
    `🏆 Confidence: ${signal.confidence}%`,
    '',
    `🎫 Trade: ${signal.pair}`,
    `⏳ Expiry: ${expiryLabel}`,
    `➡️ Entry: ${entryTime}`,
    `📈 Direction: ${dirLabel} ${dirEmoji}`,
    '',
    '↪️ Martingale Levels:',
    '• Level 1',
    '• Level 2',
    '• Level 3',
  ];

  const message = lines.join('\n');

  try {
    await bot.telegram.sendMessage(CONFIG.channelId, message);
    return true;
  } catch (err) {
    console.error('[telegram] Failed to send signal:', err);
    return false;
  }
}

/**
 * Send an error/info log to the channel.
 */
export async function sendLog(message: string): Promise<void> {
  if (!bot) return;
  try {
    await bot.telegram.sendMessage(CONFIG.channelId, `ℹ️ ${message}`);
  } catch {
    // silent
  }
}
