// Demo — show the signal template exactly as Telegram will receive it
import { analyze } from './src/analysis.js';
import { CONFIG } from './src/config.js';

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

function generateDemoCandles(): { close: number; min: number; max: number }[] {
  const candles: { close: number; min: number; max: number }[] = [];
  let price = 1.0850;
  for (let i = 0; i < 50; i++) {
    const change = (i > 30 ? 0.0003 : -0.0002) + (Math.random() - 0.5) * 0.0004;
    price += change;
    const spread = 0.0002 + Math.random() * 0.0003;
    candles.push({ close: price, min: price - spread, max: price + spread });
  }
  return candles;
}

console.log('\n═══ SIGNAL PREVIEW (as sent to Telegram) ═══\n');

const candles = generateDemoCandles();
const result = analyze(candles);

if (result) {
  const dirLabel = result.direction === 'call' ? 'BUY' : 'SELL';
  const dirEmoji = result.direction === 'call' ? '🟩' : '🟥';
  const expiryMin = CONFIG.expirySec / 60;
  const now = new Date();
  const entryTime = addSeconds(now, CONFIG.prepSeconds);
  const mart1 = addSeconds(entryTime, CONFIG.expirySec);
  const mart2 = addSeconds(entryTime, CONFIG.expirySec * 2);

  console.log('🔔 NEW SIGNAL');
  console.log('');
  console.log('🎫 EURUSD-OTC');
  console.log(`⏳ ${expiryMin}m | 🎯 ${result.confidence}`);
  console.log('');
  console.log(`➡️ Entry: ${formatTime(entryTime)}`);
  console.log(`📊 ${dirLabel} ${dirEmoji}`);
  console.log('');
  console.log('↪️ If loss:');
  console.log(`• Martingale 1 → ${formatTime(mart1)}`);
  console.log(`• Martingale 2 → ${formatTime(mart2)}`);
  console.log('');
  console.log(`(Confidence: ${result.confidence}% — ${result.votes.totalCall}C / ${result.votes.totalPut}P)`);
  console.log(`(Indicators: RSI=${result.votes.rsi.vote} | EMA=${result.votes.ema.vote} | STOCH=${result.votes.stoch.vote} | MACD=${result.votes.macd.vote} | BB=${result.votes.bb.vote})`);
} else {
  console.log('No signal — 5-indicator consensus not met');
}

console.log('\n═══ RESULT PREVIEW (after trade closes) ═══\n');
console.log('✅ EURUSD-OTC BUY — WON on initial trade');
console.log('');
console.log('or');
console.log('');
console.log('✅ EURUSD-OTC BUY — WON on martingale 1');
console.log('');
console.log('or');
console.log('');
console.log('❌ EURUSD-OTC BUY — LOST (3 levels)');