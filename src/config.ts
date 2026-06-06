import 'dotenv/config';

// ============================================================
// IQBreaker AI — Configuration
// ============================================================

export const CONFIG = {
  /** IQ Option */
  ssid: process.env.IQ_SSID || '',
  wsUrl: process.env.IQ_WS_URL || 'wss://iqoption.com/echo/websocket',
  platformId: parseInt(process.env.PLATFORM_ID || '15', 10),
  host: 'https://iqoption.com',
  balanceType: process.env.BALANCE_TYPE || 'demo',       // 'demo' | 'real'

  /** Telegram */
  botToken: process.env.BOT_TOKEN || '',
  channelId: process.env.CHANNEL_ID || '',

  // ============================================================
  // IQBreaker Engine
  // ============================================================

  /** Primary pair to analyze */
  pair: process.env.PAIR || 'EURUSD-OTC',

  /** Scan interval in seconds (default: 3 min = 180s) */
  scanIntervalSec: parseInt(process.env.SCAN_INTERVAL_SEC || '180', 10),

  /** Candle timeframe in seconds (default: 60s = 1m candles) */
  candleTimeframeSec: parseInt(process.env.CANDLE_TIMEFRAME_SEC || '60', 10),

  /** Number of candles to fetch for analysis (default: 50) */
  candleCount: parseInt(process.env.CANDLE_COUNT || '50', 10),

  /** Trade expiry in seconds (default: 180s = 3min) */
  expirySec: parseInt(process.env.EXPIRY_SEC || '180', 10),

  /** Prep time before entry (default: 0 — execute immediately on signal) */
  prepSeconds: parseInt(process.env.PREP_SECONDS || '0', 10),

  // ============================================================
  // Position Sizing — Fixed Fractional
  // ============================================================

  /** Risk per trade as fraction of balance (default: 0.02 = 2%) */
  riskFraction: parseFloat(process.env.RISK_FRACTION || '0.02'),

  /** Base amount in account currency (default: 1.0) */
  baseAmount: parseFloat(process.env.BASE_AMOUNT || '1.0'),

  // ============================================================
  // Smart Recovery (optional — only active if SMART_RECOVERY=true)
  // ============================================================

  smartRecovery: process.env.SMART_RECOVERY?.toLowerCase() === 'true' || false,

  /** Max recovery rounds (default: 6) */
  maxRecoveryRounds: parseInt(process.env.MAX_RECOVERY_ROUNDS || '6', 10),

  /** Recovery multiplier per round (default: 2 = double stake each loss) */
  recoveryMultiplier: parseFloat(process.env.RECOVERY_MULTIPLIER || '2.0'),

  /** Minimum confidence threshold to trade (default: 75 = 3/4 votes) */
  minConfidence: parseInt(process.env.MIN_CONFIDENCE || '75', 10),

  /** WAT = UTC+1; override via TIMEZONE_OFFSET */
  timezoneOffset: parseInt(process.env.TIMEZONE_OFFSET || '1', 10),
} as const;
