// Multi-Account Bot Interface
// ============================
// Handles /link, /unlink, /status, /settings commands

import { Telegraf, Context } from 'telegraf';
import { CONFIG } from './config.js';
import {
  linkAccount,
  unlinkAccount,
  getAccount,
  updateAccount,
  getAllAccounts,
  getUserCount,
  type UserAccount,
} from './db.js';

let bot: Telegraf | null = null;

export function initUserBot(): Telegraf {
  bot = new Telegraf(CONFIG.botToken);

  // ============================================================
  // /start — welcome + instructions
  // ============================================================
  bot.start(async (ctx: Context) => {
    const name = ctx.from?.first_name || 'Trader';
    await ctx.reply(
      `👋 Welcome ${name} to IQBreaker AI!\n\n`
      + `I automatically trade IQ Option for you using a 5-indicator consensus system.\n\n`
      + `**Commands:**\n`
      + `/link <SSID> — Link your IQ Option account\n`
      + `/unlink — Remove your linked account\n`
      + `/status — View your account + trade stats\n`
      + `/settings — View/change your trading settings\n\n`
      + `**Need your IQ SSID?**\n`
      + `1. Login to IQ Option in browser\n`
      + `2. Open DevTools (F12) → Application → Cookies\n`
      + `3. Copy the value of \`ssid\` cookie\n\n`
      + `⚠️ Start with DEMO balance first!`,
    );
  });

  // ============================================================
  // /link <SSID> — Link IQ Option account
  // ============================================================
  bot.command('link', async (ctx: Context) => {
    const telegramId = ctx.from?.id;
    if (!telegramId) {
      await ctx.reply('❌ Could not identify your Telegram ID.');
      return;
    }

    const args = ctx.message && 'text' in ctx.message
      ? ctx.message.text.split(' ').slice(1)
      : [];

    const ssid = args[0]?.trim();
    if (!ssid) {
      await ctx.reply(
        '❌ Usage: `/link YOUR_IQ_SSID`\n\n'
        + 'Get your SSID from IQ Option:\n'
        + 'DevTools → Application → Cookies → ssid',
      );
      return;
    }

    const username = ctx.from?.username;
    const account = linkAccount(telegramId, ssid, username);

    await ctx.reply(
      `✅ **IQ Option account linked!**\n\n`
      + `Balance: ${account.balanceType === 'demo' ? '📘 Demo' : '📗 Real'}\n`
      + `Risk: ${(account.riskFraction * 100).toFixed(1)}% per trade\n`
      + `Smart Recovery: ${account.smartRecovery ? '✅ ON' : '❌ OFF'}\n\n`
      + `Use /settings to change your preferences.\n`
      + `Use /status to see your trading stats.`,
    );
  });

  // ============================================================
  // /unlink — Remove account
  // ============================================================
  bot.command('unlink', async (ctx: Context) => {
    const telegramId = ctx.from?.id;
    if (!telegramId) return;

    const removed = unlinkAccount(telegramId);
    if (removed) {
      await ctx.reply('✅ Your IQ Option account has been unlinked. No more trades will be placed for you.');
    } else {
      await ctx.reply('❌ You don\'t have a linked account. Use /link to add one.');
    }
  });

  // ============================================================
  // /status — View account + stats
  // ============================================================
  bot.command('status', async (ctx: Context) => {
    const telegramId = ctx.from?.id;
    if (!telegramId) return;

    const account = getAccount(telegramId);
    if (!account) {
      await ctx.reply('❌ No account linked. Use /link to connect your IQ Option account.');
      return;
    }

    const winRate = account.totalTrades > 0
      ? Math.round((account.totalWins / account.totalTrades) * 100)
      : 0;

    const lines = [
      `📊 **Your IQBreaker Account**`,
      '',
      `🔗 Status: ${account.active ? '✅ Active' : '⏸ Paused'}`,
      `💳 Balance: ${account.balanceType === 'demo' ? '📘 Demo' : '📗 Real'}`,
      `🎯 Risk: ${(account.riskFraction * 100).toFixed(1)}%`,
      `🔁 Smart Recovery: ${account.smartRecovery ? '✅ ON' : '❌ OFF'}`,
      '',
      `**Trade Stats:**`,
      `📊 Total Trades: ${account.totalTrades}`,
      `✅ Won: ${account.totalWins}`,
      `❌ Lost: ${account.totalLosses}`,
      `🎯 Win Rate: ${winRate}%`,
      `💰 P&L: ${account.totalPnl >= 0 ? '+' : ''}${account.totalPnl.toFixed(2)}`,
    ];

    await ctx.reply(lines.join('\n'));
  });

  // ============================================================
  // /settings — View/change settings
  // ============================================================
  bot.command('settings', async (ctx: Context) => {
    const telegramId = ctx.from?.id;
    if (!telegramId) return;

    const account = getAccount(telegramId);
    if (!account) {
      await ctx.reply('❌ No account linked. Use /link first.');
      return;
    }

    const args = ctx.message && 'text' in ctx.message
      ? ctx.message.text.split(' ').slice(1)
      : [];

    if (args.length === 0) {
      await ctx.reply(
        `⚙️ **Your Settings**\n\n`
        + `Risk: ${(account.riskFraction * 100).toFixed(1)}%\n`
        + `Smart Recovery: ${account.smartRecovery ? '✅ ON' : '❌ OFF'}\n`
        + `Max Recovery Rounds: ${account.maxRecoveryRounds}\n`
        + `Balance: ${account.balanceType}\n`
        + `Active: ${account.active ? '✅ Yes' : '❌ No'}\n\n`
        + `**Change settings:**\n`
        + `/settings risk 5 — Set risk to 5%\n`
        + `/settings recovery on — Enable Smart Recovery\n`
        + `/settings recovery off — Disable Smart Recovery\n`
        + `/settings rounds 6 — Set max recovery rounds\n`
        + `/settings balance real — Switch to real balance\n`
        + `/settings balance demo — Switch to demo\n`
        + `/settings pause — Pause trading\n`
        + `/settings resume — Resume trading`,
      );
      return;
    }

    const setting = args[0].toLowerCase();
    const value = args[1]?.toLowerCase();

    // Parse and apply settings
    const updates: Partial<Pick<UserAccount, 'riskFraction' | 'smartRecovery' | 'maxRecoveryRounds' | 'active' | 'balanceType'>> = {};

    if (setting === 'risk' && value) {
      const pct = parseFloat(value);
      if (isNaN(pct) || pct <= 0 || pct > 50) {
        await ctx.reply('❌ Risk must be between 0.1 and 50.');
        return;
      }
      updates.riskFraction = pct / 100;
    } else if (setting === 'recovery') {
      if (value === 'on' || value === 'true' || value === '1') updates.smartRecovery = true;
      else if (value === 'off' || value === 'false' || value === '0') updates.smartRecovery = false;
      else {
        await ctx.reply('❌ Usage: `/settings recovery on` or `/settings recovery off`');
        return;
      }
    } else if (setting === 'rounds' && value) {
      const r = parseInt(value);
      if (isNaN(r) || r < 1 || r > 10) {
        await ctx.reply('❌ Rounds must be between 1 and 10.');
        return;
      }
      updates.maxRecoveryRounds = r;
    } else if (setting === 'balance') {
      if (value === 'demo' || value === 'real') updates.balanceType = value;
      else {
        await ctx.reply('❌ Usage: `/settings balance demo` or `/settings balance real`');
        return;
      }
    } else if (setting === 'pause') {
      updates.active = false;
    } else if (setting === 'resume') {
      updates.active = true;
    } else {
      await ctx.reply('❌ Unknown setting. Use /settings to see options.');
      return;
    }

    const updated = updateAccount(telegramId, updates);
    if (updated) {
      await ctx.reply('✅ Settings updated! Use /status to see your account.');
    } else {
      await ctx.reply('❌ Failed to update settings.');
    }
  });

  // ============================================================
  // /help
  // ============================================================
  bot.help(async (ctx: Context) => {
    await ctx.reply(
      `🤖 **IQBreaker AI Bot**\n\n`
      + `**Commands:**\n`
      + `/link <SSID> — Link your IQ Option account\n`
      + `/unlink — Remove your linked account\n`
      + `/status — View account & trade stats\n`
      + `/settings — View/change your risk & recovery settings\n`
      + `/help — Show this message\n\n`
      + `**How it works:**\n`
      + `• Our 5-indicator AI scans EURUSD-OTC every 3 minutes\n`
      + `• When a signal fires (≥3/5 consensus), we trade for ALL linked accounts\n`
      + `• 3-min expiry, fixed fractional risk (% of balance)\n`
      + `• Smart Recovery doubles stake on loss (optional)\n\n`
      + `⚠️ Start with DEMO balance to test!`,
    );
  });

  return bot;
}

// ============================================================
// Admin command — broadcast to all users
// ============================================================
export async function broadcastToAll(message: string): Promise<void> {
  if (!bot) return;
  const users = getAllAccounts();
  for (const user of users) {
    try {
      await bot.telegram.sendMessage(user.telegramId, message);
    } catch {
      // User might have blocked the bot — skip
    }
  }
}

// ============================================================
// Send a trade result to a specific user
// ============================================================
export async function sendUserResult(
  telegramId: number,
  message: string,
): Promise<void> {
  if (!bot) return;
  try {
    await bot.telegram.sendMessage(telegramId, message);
  } catch {
    console.error(`[bot] Failed to send to user ${telegramId}`);
  }
}