// VELTRIX + IQBreaker — Telegram Templates
// ==========================================

import { Telegraf } from 'telegraf';
import { CONFIG } from './config.js';
import type { AnalysisResult } from './analysis.js';
import type { TradeResult } from './trade.js';

export interface TradeSignal {
  pair: string;
  direction: 'call' | 'put';
  confidence: number;
  votes: AnalysisResult['votes'];
  timestamp: Date;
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
  return `${h12}:${String(mins).padStart(2, '0')} ${ampm} WAT`;
}

function addSeconds(d: Date, s: number): Date {
  return new Date(d.getTime() + s * 1000);
}

// ============================================================
// Signal template (matches live bot format)
//
// 🔔 NEW SIGNAL
//
// 🎫 EURUSD-OTC
// ⏳ 3m | 🎯 80
//
// ➡️ Entry: 8:45 pm WAT
// 📊 SELL 🟥
//
// ↪️ If loss:
// • Martingale 1 → 8:48 pm WAT
// • Martingale 2 → 8:51 pm WAT
// ============================================================
export async function sendSignal(signal: TradeSignal): Promise<boolean> {
  if (!bot) return false;

  const { pair, direction, confidence, timestamp } = signal;
  const dirLabel = direction === 'call' ? 'BUY' : 'SELL';
  const dirEmoji = direction === 'call' ? '🟩' : '🟥';
  const expiryMin = CONFIG.expirySec / 60;

  // Entry time = signal time + prep
  const entryTime = addSeconds(timestamp, CONFIG.prepSeconds);
  // Martingale times
  const mart1 = addSeconds(entryTime, CONFIG.expirySec);
  const mart2 = addSeconds(entryTime, CONFIG.expirySec * 2);

  const lines = [
    '🔔 NEW SIGNAL',
    '',
    `🎫 ${pair}`,
    `⏳ ${expiryMin}m | 🎯 ${confidence}`,
    '',
    `➡️ Entry: ${formatTime(entryTime)}`,
    `📊 ${dirLabel} ${dirEmoji}`,
    '',
    '↪️ If loss:',
    `• Martingale 1 → ${formatTime(mart1)}`,
    `• Martingale 2 → ${formatTime(mart2)}`,
  ];

  try {
    await bot.telegram.sendMessage(CONFIG.channelId, lines.join('\n'));
    return true;
  } catch (err) {
    console.error('[telegram] sendSignal failed:', err);
    return false;
  }
}

// ============================================================
// Trade result (matches live bot format)
//
// ✅ EURUSD-OTC BUY — WON on initial trade
// or
// ❌ EURUSD-OTC BUY — LOST (3 levels)
// ============================================================
export async function sendTradeResult(
  pair: string,
  direction: string,
  trades: TradeResult[],
): Promise<void> {
  if (!bot) return;

  const dirLabel = direction === 'call' ? 'BUY' : 'SELL';
  const winningTrade = trades.find(t => t.result === 'WIN');
  const lostAll = trades.every(t => t.result === 'LOSS');

  let message: string;

  if (winningTrade) {
    const roundLabel = winningTrade.round === 0
      ? 'initial trade'
      : `martingale ${winningTrade.round}`;
    message = `✅ ${pair} ${dirLabel} — WON on ${roundLabel}`;
  } else if (lostAll) {
    const levelsPlayed = trades.length;
    message = `❌ ${pair} ${dirLabel} — LOST (${levelsPlayed} levels)`;
  } else {
    const errors = trades.filter(t => t.result === 'ERROR').length;
    message = `⚠️ ${pair} ${dirLabel} — ERROR (${errors} trade${errors > 1 ? 's' : ''} failed)`;
  }

  try {
    await bot.telegram.sendMessage(CONFIG.channelId, message);
  } catch { /* silent */ }
}

// ============================================================
// Bot log
// ============================================================
export async function sendLog(message: string): Promise<void> {
  if (!bot) return;
  try {
    await bot.telegram.sendMessage(CONFIG.channelId, `ℹ️ ${message}`);
  } catch { /* silent */ }
}

// ============================================================
// Daily summary
// ============================================================
export interface SessionStats {
  totalSignals: number;
  won: number;
  lost: number;
  errors: number;
  profit: number;
  bestConfidence: number;
  worstConfidence: number;
  pair: string;
  smartRecoveryUsed: number;
  smartRecoveryHelped: number;
}

export async function sendDailySummary(stats: SessionStats): Promise<void> {
  if (!bot) return;

  const totalTrades = stats.won + stats.lost;
  const winRate = totalTrades > 0 ? Math.round((stats.won / totalTrades) * 100) : 0;
  const emoji = stats.profit >= 0 ? '📈' : '📉';

  const lines = [
    `${emoji} Daily Summary`,
    '',
    `🎫 ${stats.pair}`,
    `📊 Signals: ${stats.totalSignals}`,
    `✅ Won: ${stats.won}`,
    `❌ Lost: ${stats.lost}`,
    `⚠️ Errors: ${stats.errors}`,
    `🎯 Win Rate: ${winRate}%`,
    `💰 P&L: ${stats.profit >= 0 ? '+' : ''}${stats.profit.toFixed(2)}`,
    `🏆 Best: ${stats.bestConfidence}%`,
    `📉 Worst: ${stats.worstConfidence}%`,
  ];

  if (stats.smartRecoveryHelped > 0) {
    lines.push('');
    lines.push(`🔁 Smart Recovery recovered ${stats.smartRecoveryHelped}×`);
  }

  try {
    await bot.telegram.sendMessage(CONFIG.channelId, lines.join('\n'));
  } catch { /* silent */ }
}