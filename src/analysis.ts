// VELTRIX + IQBreaker Fusion — 5-Indicator Consensus Analysis
// ============================================================
// Original 3 indicators (RSI tightened, EMA crossover, Stochastic) KEPT exactly
// ADDED: MACD(12/26/9) + Bollinger Bands(20,2) from IQBreaker AI
// Now a 5-indicator voting system for higher accuracy

export interface Candle {
  close: number;
  min: number;
  max: number;
}

export interface VoteBreakdown {
  rsi: VoteDetail;
  ema: VoteDetail;
  stoch: VoteDetail;
  macd: VoteDetail;
  bb: VoteDetail;
  totalCall: number;
  totalPut: number;
  totalDirectional: number;
}

export interface VoteDetail {
  vote: 'call' | 'put' | 'neutral';
  label: string; // human-readable detail
}

export interface AnalysisResult {
  direction: 'call' | 'put';
  confidence: number; // 0–100
  details: string[];
  votes: VoteBreakdown;
}

export function analyze(candles: Candle[]): AnalysisResult | null {
  if (candles.length < 30) return null;

  const closes = candles.map(c => c.close);
  const highs = candles.map(c => c.max);
  const lows = candles.map(c => c.min);

  // ============================================================
  // 1. RSI (14) — Momentum (ORIGINAL — tightened thresholds)
  // ============================================================
  const rsi = computeRSI(closes, 14);
  let rsiVote: VoteDetail;
  if (rsi > 75) {
    rsiVote = { vote: 'put', label: 'overbought S-' };
  } else if (rsi < 25) {
    rsiVote = { vote: 'call', label: 'oversold C+' };
  } else if (rsi > 55) {
    rsiVote = { vote: 'call', label: 'RSI C+' };
  } else if (rsi < 45) {
    rsiVote = { vote: 'put', label: 'RSI S-' };
  } else {
    rsiVote = { vote: 'neutral', label: 'RSI neutral' };
  }

  // ============================================================
  // 2. EMA Crossover (9 / 21) — Trend (ORIGINAL — with spread)
  // ============================================================
  const ema9 = computeEMA(closes, 9);
  const ema21 = computeEMA(closes, 21);
  const emaSpread = Math.abs(ema9 - ema21) / ema21;
  let emaVote: VoteDetail;
  if (emaSpread < 0.001) {
    emaVote = { vote: 'neutral', label: 'EMA neutral' };
  } else if (ema9 > ema21) {
    emaVote = { vote: 'call', label: 'EMA C+' };
  } else {
    emaVote = { vote: 'put', label: 'EMA S-' };
  }

  // ============================================================
  // 3. Stochastic (14, 3, 3) — Momentum (ORIGINAL)
  // ============================================================
  const stoch = computeStochastic(closes, highs, lows, 14, 3, 3);
  const stochBull = stoch.k < 20 || (stoch.k > stoch.d && stoch.k < 80);
  const stochBear = stoch.k > 80 || (stoch.k < stoch.d && stoch.k > 20);
  let stochVote: VoteDetail;
  if (stoch.k > 80) {
    stochVote = { vote: 'put', label: 'stoch overbought S-' };
  } else if (stoch.k < 20) {
    stochVote = { vote: 'call', label: 'stoch oversold C+' };
  } else if (stochBull && stoch.kPrev < 20) {
    stochVote = { vote: 'call', label: 'stoch C+' };
  } else if (stochBear && stoch.kPrev > 80) {
    stochVote = { vote: 'put', label: 'stoch S-' };
  } else if (stochBull) {
    stochVote = { vote: 'call', label: 'stoch C+' };
  } else if (stochBear) {
    stochVote = { vote: 'put', label: 'stoch S-' };
  } else {
    stochVote = { vote: 'neutral', label: 'stoch neutral' };
  }

  // ============================================================
  // 4. MACD (12 / 26 / 9) — Momentum & Trend Strength (IQBreaker ADDED)
  // ============================================================
  const { macdLine, signalLine } = computeMACD(closes, 12, 26, 9);
  let macdVote: VoteDetail;
  if (macdLine === null || signalLine === null) {
    macdVote = { vote: 'neutral', label: 'MACD insufficient data' };
  } else if (macdLine > signalLine) {
    macdVote = { vote: 'call', label: 'MACD C+' };
  } else if (macdLine < signalLine) {
    macdVote = { vote: 'put', label: 'MACD S-' };
  } else {
    macdVote = { vote: 'neutral', label: 'MACD neutral' };
  }

  // ============================================================
  // 5. Bollinger Bands (20, 2) — Volatility & Reversal (IQBreaker ADDED)
  // ============================================================
  const { upper, lower, middle } = computeBollingerBands(closes, 20, 2);
  const lastClose = closes[closes.length - 1];
  const touchThreshold = 0.005 * lastClose; // 0.5% tolerance for "touch"
  let bbVote: VoteDetail;
  if (lastClose <= lower + touchThreshold) {
    bbVote = { vote: 'call', label: 'BB oversold C+' };
  } else if (lastClose >= upper - touchThreshold) {
    bbVote = { vote: 'put', label: 'BB overbought S-' };
  } else if (lastClose > lower + touchThreshold && lastClose < middle) {
    // Price below middle band but not touching lower → mild bullish
    bbVote = { vote: 'call', label: 'BB lower half C+' };
  } else if (lastClose >= middle && lastClose < upper - touchThreshold) {
    // Price above middle but not touching upper → mild bearish
    bbVote = { vote: 'put', label: 'BB upper half S-' };
  } else {
    bbVote = { vote: 'neutral', label: 'BB neutral' };
  }

  // ============================================================
  // IQBreaker-style Vote Tally — 5 indicators
  // ============================================================
  const votes: VoteDetail[] = [rsiVote, emaVote, stochVote, macdVote, bbVote];
  const callVotes = votes.filter(v => v.vote === 'call').length;
  const putVotes = votes.filter(v => v.vote === 'put').length;
  const totalDirectional = callVotes + putVotes;
  const details = votes.map(v => v.label);

  // ============================================================
  // Decision: IQBreaker voting rules
  // 5/5 or 4/5 → strong execute
  // 3/5       → execute (majority)
  // 2/5       → split — skip
  // 1/5 or 0/5 → weak — skip
  // ============================================================
  if (totalDirectional < 3 || callVotes === putVotes) {
    return null;
  }

  const direction: 'call' | 'put' = callVotes > putVotes ? 'call' : 'put';
  // Confidence = absolute majority strength
  const majority = Math.max(callVotes, putVotes);
  const confidence = Math.round((majority / 5) * 100);

  return {
    direction,
    confidence,
    details,
    votes: {
      rsi: rsiVote,
      ema: emaVote,
      stoch: stochVote,
      macd: macdVote,
      bb: bbVote,
      totalCall: callVotes,
      totalPut: putVotes,
      totalDirectional,
    },
  };
}

// ============================================================
// Indicator Implementations
// ============================================================

// 1. RSI (ORIGINAL — unchanged)
function computeRSI(closes: number[], period: number): number {
  if (closes.length < period + 1) return 50;
  const changes: number[] = [];
  for (let i = 1; i < closes.length; i++) {
    changes.push(closes[i] - closes[i - 1]);
  }
  let avgGain = 0;
  let avgLoss = 0;
  for (let i = 0; i < period; i++) {
    if (changes[i] > 0) avgGain += changes[i];
    else avgLoss += -changes[i];
  }
  avgGain /= period;
  avgLoss /= period;
  for (let i = period; i < changes.length; i++) {
    const gain = changes[i] > 0 ? changes[i] : 0;
    const loss = changes[i] < 0 ? -changes[i] : 0;
    avgGain = (avgGain * (period - 1) + gain) / period;
    avgLoss = (avgLoss * (period - 1) + loss) / period;
  }
  if (avgLoss === 0) return 100;
  return 100 - 100 / (1 + avgGain / avgLoss);
}

// 2. EMA (ORIGINAL — unchanged)
function computeEMA(closes: number[], period: number): number {
  if (closes.length < period) return closes[closes.length - 1] ?? 0;
  const k = 2 / (period + 1);
  let ema = closes.slice(0, period).reduce((s, v) => s + v, 0) / period;
  for (let i = period; i < closes.length; i++) {
    ema = closes[i] * k + ema * (1 - k);
  }
  return ema;
}

// 3. Stochastic (ORIGINAL — unchanged)
interface StochasticResult {
  k: number;
  d: number;
  kPrev: number;
}

function computeStochastic(
  closes: number[],
  highs: number[],
  lows: number[],
  kPeriod: number,
  dPeriod: number,
  slowing: number,
): StochasticResult {
  const rawK: number[] = [];
  for (let i = kPeriod - 1; i < closes.length; i++) {
    const high = Math.max(...highs.slice(i - kPeriod + 1, i + 1));
    const low = Math.min(...lows.slice(i - kPeriod + 1, i + 1));
    const current = closes[i];
    if (high === low) {
      rawK.push(50);
    } else {
      rawK.push(((current - low) / (high - low)) * 100);
    }
  }

  // Slow %K = SMA of rawK
  const smoothedK: number[] = [];
  for (let i = slowing - 1; i < rawK.length; i++) {
    const slice = rawK.slice(i - slowing + 1, i + 1);
    smoothedK.push(slice.reduce((s, v) => s + v, 0) / slice.length);
  }

  // %D = SMA of smoothedK
  const finalD: number[] = [];
  for (let i = dPeriod - 1; i < smoothedK.length; i++) {
    const slice = smoothedK.slice(i - dPeriod + 1, i + 1);
    finalD.push(slice.reduce((s, v) => s + v, 0) / slice.length);
  }

  const currentK = smoothedK[smoothedK.length - 1] ?? 50;
  const prevK = smoothedK.length > 1 ? smoothedK[smoothedK.length - 2] : currentK;
  const currentD = finalD[finalD.length - 1] ?? 50;

  return { k: currentK, d: currentD, kPrev: prevK };
}

// 4. MACD (ADDED from IQBreaker)
function computeMACD(
  closes: number[],
  fastPeriod: number,
  slowPeriod: number,
  signalPeriod: number,
): { macdLine: number | null; signalLine: number | null } {
  if (closes.length < slowPeriod + signalPeriod + 5) {
    return { macdLine: null, signalLine: null };
  }

  // Current MACD line value
  const emaFast = computeEMA(closes, fastPeriod);
  const emaSlow = computeEMA(closes, slowPeriod);
  const macdLine = emaFast - emaSlow;

  // Build MACD history for signal line calculation
  const macdValues: number[] = [];
  const historyLen = Math.min(closes.length, slowPeriod + signalPeriod + 20);
  const startIdx = closes.length - historyLen;
  for (let i = startIdx; i < closes.length; i++) {
    const slice = closes.slice(0, i + 1);
    if (slice.length < slowPeriod + 1) continue;
    const fEma = computeEMA(slice, fastPeriod);
    const sEma = computeEMA(slice, slowPeriod);
    macdValues.push(fEma - sEma);
  }

  if (macdValues.length < signalPeriod + 1) {
    return { macdLine, signalLine: null };
  }

  const signalLine = computeEMA(macdValues, signalPeriod);
  return { macdLine, signalLine };
}

// 5. Bollinger Bands (ADDED from IQBreaker)

function computeBollingerBands(
  closes: number[],
  period: number,
  stdDevMultiplier: number,
): { upper: number; middle: number; lower: number } {
  if (closes.length < period) {
    const avg = closes.reduce((s, v) => s + v, 0) / closes.length;
    return { upper: avg * 1.05, middle: avg, lower: avg * 0.95 };
  }

  const recent = closes.slice(closes.length - period);
  const mid = recent.reduce((s, v) => s + v, 0) / period;

  // Population standard deviation
  const variance = recent.reduce((s, v) => s + (v - mid) ** 2, 0) / period;
  const stdDev = Math.sqrt(variance);

  return {
    upper: mid + stdDevMultiplier * stdDev,
    middle: mid,
    lower: mid - stdDevMultiplier * stdDev,
  };
}