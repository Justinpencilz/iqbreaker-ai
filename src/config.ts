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

  /** Signal gate — scan all pairs, send best signal, then wait */
  gateWindowMs: parseInt(process.env.GATE_WINDOW_MS || '300000', 10), // 5 min default

  /** Signal engine */
  minConfidence: parseInt(process.env.MIN_CONFIDENCE || '60', 10),
  prepMinutes: parseInt(process.env.PREP_MINUTES || '5', 10),
  expirySec: parseInt(process.env.EXPIRY_SEC || '300', 10),

  /** Pairs to scan */
  watchedPairs: (process.env.WATCHED_PAIRS || 'EURUSD-OTC,GBPJPY-OTC,EURJPY-OTC,USDCAD-OTC,EURGBP-OTC')
    .split(',')
    .map(s => s.trim()),

  candleCount: 35,
  candleTimeframeSec: 60,

  /** WAT = UTC+1; override via TIMEZONE_OFFSET in .env */
  timezoneOffset: parseInt(process.env.TIMEZONE_OFFSET || '1', 10),
} as const;
