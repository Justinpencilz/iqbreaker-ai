export interface Candle {
  close: number;
  min: number;
  max: number;
}

export interface AnalysisResult {
  direction: 'call' | 'put';
  confidence: number; // 0–100
  details: string[];
}

export function analyze(candles: Candle[]): AnalysisResult | null {
  if (candles.length < 30) return null;

  const closes = candles.map(c => c.close);
  const highs = candles.map(c => c.max);
  const lows = candles.map(c => c.min);

  const rsi = computeRSI(closes, 14);
  const ema9 = computeEMA(closes, 9);
  const ema21 = computeEMA(closes, 21);
  const stoch = computeStochastic(closes, highs, lows, 14, 3, 3);

  const votes: string[] = [];

  // --- RSI vote (tightened thresholds) ---
  if (rsi > 75) {
    votes.push('overbought S-');
  } else if (rsi < 25) {
    votes.push('oversold C+');
  } else if (rsi > 55) {
    votes.push('RSI C+');
  } else if (rsi < 45) {
    votes.push('RSI S-');
  } else {
    votes.push('RSI neutral'); // 45–55 dead zone
  }

  // --- EMA crossover vote + minimum spread filter ---
  const emaSpread = Math.abs(ema9 - ema21) / ema21;
  if (emaSpread < 0.001) {
    votes.push('EMA neutral'); // EMAs too close — no reliable trend
  } else if (ema9 > ema21) {
    votes.push('EMA C+');
  } else {
    votes.push('EMA S-');
  }

  // --- Stochastic vote ---
  // %K above 80 = overbought, below 20 = oversold
  // Cross above 20 = bullish, cross below 80 = bearish
  const stochBull = stoch.k < 20 || (stoch.k > stoch.d && stoch.k < 80);
  const stochBear = stoch.k > 80 || (stoch.k < stoch.d && stoch.k > 20);
  if (stoch.k > 80) {
    votes.push('stoch overbought S-');
  } else if (stoch.k < 20) {
    votes.push('stoch oversold C+');
  } else if (stochBull && stoch.kPrev < 20) {
    votes.push('stoch C+');
  } else if (stochBear && stoch.kPrev > 80) {
    votes.push('stoch S-');
  } else if (stochBull) {
    votes.push('stoch C+');
  } else if (stochBear) {
    votes.push('stoch S-');
  } else {
    votes.push('stoch neutral');
  }

  // --- Tally bullish vs bearish votes ---
  const bullScore = votes.filter(v => v.includes('C+')).length;
  const bearScore = votes.filter(v => v.includes('S-')).length;
  const totalScored = bullScore + bearScore;

  // Need at least 2 indicators to have voted directionally
  if (totalScored < 2 || bullScore === bearScore) return null;

  const direction: 'call' | 'put' = bullScore > bearScore ? 'call' : 'put';
  // Confidence = majority share of directional votes (neutral votes abstain)
  const confidence = Math.round((Math.max(bullScore, bearScore) / totalScored) * 100);

  return { direction, confidence, details: votes };
}

// ----- Individual indicator implementations -----

function computeRSI(closes: number[], period: number): number {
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

function computeEMA(closes: number[], period: number): number {
  if (closes.length < period) return closes[closes.length - 1] ?? 0;
  const k = 2 / (period + 1);
  let ema = closes.slice(0, period).reduce((s, v) => s + v, 0) / period;
  for (let i = period; i < closes.length; i++) {
    ema = closes[i] * k + ema * (1 - k);
  }
  return ema;
}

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
