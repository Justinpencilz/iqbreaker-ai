// Multi-Account User Database (JSON file-based)
// =============================================

import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'fs';
import { join, dirname } from 'path';

const DB_PATH = join(process.cwd(), 'data', 'users.json');

export interface UserAccount {
  /** Telegram user ID */
  telegramId: number;
  /** Telegram username (optional) */
  username?: string;
  /** IQ Option SSID for this user */
  iqSsid: string;
  /** Demo or real trading */
  balanceType: 'demo' | 'real';
  /** Risk fraction (default: 0.02 = 2%) */
  riskFraction: number;
  /** Smart Recovery enabled */
  smartRecovery: boolean;
  /** Max recovery rounds */
  maxRecoveryRounds: number;
  /** Account is active (paused users don't get trades) */
  active: boolean;
  /** When the account was linked */
  linkedAt: string;
  /** Last trade timestamp */
  lastTradeAt?: string;
  /** Stats */
  totalTrades: number;
  totalWins: number;
  totalLosses: number;
  totalPnl: number;
}

interface UserDB {
  users: UserAccount[];
}

function loadDB(): UserDB {
  try {
    if (!existsSync(DB_PATH)) {
      const dir = dirname(DB_PATH);
      if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
      const empty: UserDB = { users: [] };
      writeFileSync(DB_PATH, JSON.stringify(empty, null, 2));
      return empty;
    }
    return JSON.parse(readFileSync(DB_PATH, 'utf-8'));
  } catch {
    return { users: [] };
  }
}

function saveDB(db: UserDB): void {
  const dir = dirname(DB_PATH);
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
  writeFileSync(DB_PATH, JSON.stringify(db, null, 2));
}

// ============================================================
// Public API
// ============================================================

/** Link a new IQ Option account to a Telegram user */
export function linkAccount(
  telegramId: number,
  iqSsid: string,
  username?: string,
  balanceType: 'demo' | 'real' = 'demo',
): UserAccount {
  const db = loadDB();

  // Check if already linked
  const existing = db.users.find(u => u.telegramId === telegramId);
  if (existing) {
    // Update SSID
    existing.iqSsid = iqSsid;
    existing.username = username || existing.username;
    existing.active = true;
    saveDB(db);
    return existing;
  }

  const account: UserAccount = {
    telegramId,
    iqSsid,
    username,
    balanceType,
    riskFraction: 0.02,
    smartRecovery: false,
    maxRecoveryRounds: 6,
    active: true,
    linkedAt: new Date().toISOString(),
    totalTrades: 0,
    totalWins: 0,
    totalLosses: 0,
    totalPnl: 0,
  };

  db.users.push(account);
  saveDB(db);
  return account;
}

/** Unlink a user's account */
export function unlinkAccount(telegramId: number): boolean {
  const db = loadDB();
  const idx = db.users.findIndex(u => u.telegramId === telegramId);
  if (idx === -1) return false;
  db.users.splice(idx, 1);
  saveDB(db);
  return true;
}

/** Get a specific user's account */
export function getAccount(telegramId: number): UserAccount | null {
  const db = loadDB();
  return db.users.find(u => u.telegramId === telegramId) ?? null;
}

/** Update user settings */
export function updateAccount(
  telegramId: number,
  updates: Partial<Pick<UserAccount, 'riskFraction' | 'smartRecovery' | 'maxRecoveryRounds' | 'active' | 'balanceType'>>,
): UserAccount | null {
  const db = loadDB();
  const user = db.users.find(u => u.telegramId === telegramId);
  if (!user) return null;

  Object.assign(user, updates);
  saveDB(db);
  return user;
}

/** Get all active accounts for trading */
export function getActiveAccounts(): UserAccount[] {
  const db = loadDB();
  return db.users.filter(u => u.active && u.iqSsid);
}

/** Get all users (for admin) */
export function getAllAccounts(): UserAccount[] {
  const db = loadDB();
  return db.users;
}

/** Get total user count */
export function getUserCount(): number {
  const db = loadDB();
  return db.users.length;
}

/** Record a trade result for a user */
export function recordTrade(
  telegramId: number,
  won: boolean,
  pnl: number,
): void {
  const db = loadDB();
  const user = db.users.find(u => u.telegramId === telegramId);
  if (!user) return;

  user.totalTrades++;
  if (won) user.totalWins++;
  else user.totalLosses++;
  user.totalPnl += pnl;
  user.lastTradeAt = new Date().toISOString();
  saveDB(db);
}