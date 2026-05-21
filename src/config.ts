import 'dotenv/config';

export const CONFIG = {
  /** IQ Option */
  ssid: process.env.IQ_SSID || '',
  wsUrl: process.env.IQ_WS_URL || 'wss://iqoption.com/echo/websocket',
  platformId: parseInt(process.env.PLATFORM_ID || '15', 10),
  host: 'https://iqoption.com',

  /** Telegram */
  botToken: process.env.BOT_TOKEN || '',
  channelId: process.env.CHANNEL_ID || '',

  /** Signal engine */
  minConfidence: parseInt(process.env.MIN_CONFIDENCE || '60', 10),
  prepMinutes: parseInt(process.env.PREP_MINUTES || '5', 10),
  expirySec: parseInt(process.env.EXPIRY_SEC || '300', 10),

  /** How long to wait between scans when no signal found (ms) */
  scanIntervalMs: parseInt(process.env.SCAN_INTERVAL_MS || '60000', 10),
  /** Cooldown after a session completes before scanning again (ms) */
  cooldownMs: parseInt(process.env.COOLDOWN_MS || '120000', 10),

  /** Trade settings (demo by default) */
  balanceType: (process.env.BALANCE_TYPE || 'demo') as 'demo' | 'live',
  baseAmount: parseFloat(process.env.BASE_AMOUNT || '1'),

  /** Martingale — 3 levels: initial, recovery 1, recovery 2 */
  martingaleMultipliers: [1, 2.5, 6],

  /** Pairs to scan */
  watchedPairs: (process.env.WATCHED_PAIRS || 'EURUSD-OTC,GBPUSD-OTC,EURJPY-OTC')
    .split(',')
    .map(s => s.trim()),

  candleCount: 35,
  candleTimeframeSec: 60,

  /** WAT = UTC+1; override via TIMEZONE_OFFSET in .env */
  timezoneOffset: parseInt(process.env.TIMEZONE_OFFSET || '1', 10),
} as const;
