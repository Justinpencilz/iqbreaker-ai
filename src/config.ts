import 'dotenv/config';

export const CONFIG = {
  /** IQ Option SSID — set via .env */
  ssid: process.env.IQ_SSID || '',

  /** SDK / WebSocket config */
  wsUrl: process.env.IQ_WS_URL || 'wss://iqoption.com/echo/websocket',
  platformId: parseInt(process.env.PLATFORM_ID || '15', 10),
  host: 'https://iqoption.com',

  /** Telegram */
  botToken: process.env.BOT_TOKEN || '',
  channelId: process.env.CHANNEL_ID || '',

  /** Signal engine */
  checkIntervalMs: parseInt(process.env.CHECK_INTERVAL_MS || '300000', 10),
  minConfidence: parseInt(process.env.MIN_CONFIDENCE || '60', 10),

  /** Pairs to scan (comma-separated in .env) */
  watchedPairs: (process.env.WATCHED_PAIRS || 'EURUSD-OTC,GBPUSD-OTC,EURJPY-OTC')
    .split(',')
    .map(s => s.trim()),

  /** Candle count for analysis */
  candleCount: 35,
  /** Timeframe in seconds for candles */
  candleTimeframeSec: 60,
} as const;
