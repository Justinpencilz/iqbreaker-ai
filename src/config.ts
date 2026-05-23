import 'dotenv/config';

export interface SessionConfig {
  name: string;
  startHour: number;        // WAT, inclusive
  endHour: number;          // WAT, exclusive
  expirySec: number;        // trade expiry = candle timeframe = gate interval
  candleTimeframeSec: number;
  candleCount: number;
}

export const SESSIONS: SessionConfig[] = [
  { name: 'morning',   startHour: 6,  endHour: 11, expirySec: 300, candleTimeframeSec: 300, candleCount: 35 },
  { name: 'afternoon', startHour: 13, endHour: 17, expirySec: 180, candleTimeframeSec: 180, candleCount: 35 },
  { name: 'evening',   startHour: 19, endHour: 23, expirySec: 60,  candleTimeframeSec: 60,  candleCount: 35 },
];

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

  /** Pairs to scan */
  watchedPairs: (process.env.WATCHED_PAIRS || 'EURUSD-OTC,GBPJPY-OTC,EURJPY-OTC,USDCAD-OTC,EURGBP-OTC')
    .split(',')
    .map(s => s.trim()),

  /** WAT = UTC+1; override via TIMEZONE_OFFSET in .env */
  timezoneOffset: parseInt(process.env.TIMEZONE_OFFSET || '1', 10),
} as const;
