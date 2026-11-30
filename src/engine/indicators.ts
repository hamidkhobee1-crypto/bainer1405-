/**
 * کتابخانهٔ استاندارد اندیکاتورها (v4.0.0) — تنها مرجع محاسبات ریاضی موتورهای جدید.
 *
 * قواعد:
 *  - هموارسازی ویلدر برای RSI/ATR/ADX (استاندارد صنعت؛ رفع ایراد ADX غیراستاندارد filters.ts).
 *  - EMA با بذر SMA(period) — رفتار قطعی و قابل تست.
 *  - همهٔ توابع خالص‌اند: بدون fetch، بدون DOM، بدون حالت.
 *  - خروجی null به معنی «دادهٔ ناکافی» است؛ هیچ fail-open پنهانی وجود ندارد.
 */

import type { Candle } from '../types/trading';

export function sma(values: number[], period: number): number | null {
  if (values.length < period || period <= 0) return null;
  let sum = 0;
  for (let i = values.length - period; i < values.length; i++) sum += values[i];
  return sum / period;
}

/** EMA استاندارد: بذر = SMA(first `period`)؛ طول ناکافی → null */
export function emaSeries(values: number[], period: number): number[] | null {
  if (values.length < period || period <= 0) return null;
  const k = 2 / (period + 1);
  const out: number[] = new Array(values.length).fill(NaN);
  let seed = 0;
  for (let i = 0; i < period; i++) seed += values[i];
  let e = seed / period;
  out[period - 1] = e;
  for (let i = period; i < values.length; i++) {
    e = values[i] * k + e * (1 - k);
    out[i] = e;
  }
  return out;
}

export function ema(values: number[], period: number): number | null {
  const s = emaSeries(values, period);
  return s ? s[s.length - 1] : null;
}

/** RSI ویلدر — مقدار مرجع همان محاسبات کتابخانه‌های استاندارد */
export function rsiWilder(closes: number[], period = 14): number | null {
  if (closes.length < period + 1) return null;
  let gain = 0, loss = 0;
  for (let i = 1; i <= period; i++) {
    const d = closes[i] - closes[i - 1];
    if (d >= 0) gain += d; else loss -= d;
  }
  let avgGain = gain / period;
  let avgLoss = loss / period;
  for (let i = period + 1; i < closes.length; i++) {
    const d = closes[i] - closes[i - 1];
    avgGain = (avgGain * (period - 1) + Math.max(d, 0)) / period;
    avgLoss = (avgLoss * (period - 1) + Math.max(-d, 0)) / period;
  }
  if (avgLoss === 0) return avgGain === 0 ? 50 : 100;
  const rs = avgGain / avgLoss;
  return 100 - 100 / (1 + rs);
}

export interface MacdResult { macd: number; signal: number; histogram: number }

export function macd(closes: number[], fast = 12, slow = 26, signalPeriod = 9): MacdResult | null {
  if (closes.length < slow + signalPeriod) return null;
  const emaFast = emaSeries(closes, fast);
  const emaSlow = emaSeries(closes, slow);
  if (!emaFast || !emaSlow) return null;
  const macdLine: number[] = [];
  for (let i = 0; i < closes.length; i++) {
    if (Number.isFinite(emaFast[i]) && Number.isFinite(emaSlow[i])) macdLine.push(emaFast[i] - emaSlow[i]);
  }
  if (macdLine.length < signalPeriod) return null;
  const sig = emaSeries(macdLine, signalPeriod);
  if (!sig) return null;
  const lastMacd = macdLine[macdLine.length - 1];
  const lastSig = sig[sig.length - 1];
  return { macd: lastMacd, signal: lastSig, histogram: lastMacd - lastSig };
}

/** RSI سری برای StochRSI */
export function rsiSeries(closes: number[], period = 14): number[] | null {
  if (closes.length < period + 1) return null;
  const out: number[] = new Array(closes.length).fill(NaN);
  let gain = 0, loss = 0;
  for (let i = 1; i <= period; i++) {
    const d = closes[i] - closes[i - 1];
    if (d >= 0) gain += d; else loss -= d;
  }
  let avgGain = gain / period;
  let avgLoss = loss / period;
  out[period] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
  for (let i = period + 1; i < closes.length; i++) {
    const d = closes[i] - closes[i - 1];
    avgGain = (avgGain * (period - 1) + Math.max(d, 0)) / period;
    avgLoss = (avgLoss * (period - 1) + Math.max(-d, 0)) / period;
    out[i] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
  }
  return out;
}

export interface StochRsiResult { k: number; d: number }

export function stochRsi(closes: number[], rsiPeriod = 14, stochPeriod = 14, smoothK = 3, smoothD = 3): StochRsiResult | null {
  const series = rsiSeries(closes, rsiPeriod);
  if (!series) return null;
  const valid = series.filter((v) => Number.isFinite(v));
  if (valid.length < stochPeriod + smoothK + smoothD - 1) return null;
  const raws: number[] = [];
  for (let i = series.length - stochPeriod; i < series.length; i++) {
    if (!Number.isFinite(series[i])) return null;
    const win = valid.slice(Math.max(0, valid.length - stochPeriod));
    const min = Math.min(...win);
    const max = Math.max(...win);
    raws.push(max - min === 0 ? 50 : ((series[i] - min) / (max - min)) * 100);
  }
  const k = sma(raws, smoothK);
  if (k === null) return null;
  const d = sma(raws.slice(-(smoothK)), smoothK); // تقریب D روی آخرین Kها — قطعی
  return { k, d: d ?? k };
}

export function trueRange(c: Candle, prev: Candle): number {
  return Math.max(c.high - c.low, Math.abs(c.high - prev.close), Math.abs(c.low - prev.close));
}

/** ATR ویلدر */
export function atrWilder(candles: Candle[], period = 14): number | null {
  if (candles.length < period + 1) return null;
  let trSum = 0;
  for (let i = 1; i <= period; i++) trSum += trueRange(candles[i], candles[i - 1]);
  let atr = trSum / period;
  for (let i = period + 1; i < candles.length; i++) {
    atr = (atr * (period - 1) + trueRange(candles[i], candles[i - 1])) / period;
  }
  return atr;
}

/** ATR میانگین سادهٔ پنجرهٔ اخیر — برای آستانه‌های نسبتی */
export function atrSimple(candles: Candle[], period = 14): number | null {
  if (candles.length < period + 1) return null;
  let sum = 0;
  for (let i = candles.length - period; i < candles.length; i++) {
    sum += trueRange(candles[i], candles[i - 1]);
  }
  return sum / period;
}

export interface AdxResult { adx: number; plusDI: number; minusDI: number }

/** ADX استاندارد ویلدر با هموارسازی کامل — رفع ایراد ADX تک‌پنجره‌ای نسخهٔ قبلی */
export function adxWilder(candles: Candle[], period = 14): AdxResult | null {
  if (candles.length < period * 2 + 1) return null;
  const trs: number[] = [], plusDMs: number[] = [], minusDMs: number[] = [];
  for (let i = 1; i < candles.length; i++) {
    const c = candles[i], p = candles[i - 1];
    const up = c.high - p.high;
    const down = p.low - c.low;
    plusDMs.push(up > down && up > 0 ? up : 0);
    minusDMs.push(down > up && down > 0 ? down : 0);
    trs.push(trueRange(c, p));
  }
  // هموارسازی ویلدر روی period اول + ادامهٔ بازگشتی
  let tr = trs.slice(0, period).reduce((a, b) => a + b, 0);
  let pdm = plusDMs.slice(0, period).reduce((a, b) => a + b, 0);
  let mdm = minusDMs.slice(0, period).reduce((a, b) => a + b, 0);
  const dxs: number[] = [];
  const pushDx = () => {
    if (tr <= 0) { dxs.push(0); return; }
    const pdi = (100 * pdm) / tr;
    const mdi = (100 * mdm) / tr;
    const denom = pdi + mdi;
    dxs.push(denom === 0 ? 0 : (100 * Math.abs(pdi - mdi)) / denom);
  };
  pushDx();
  for (let i = period; i < trs.length; i++) {
    tr = tr - tr / period + trs[i];
    pdm = pdm - pdm / period + plusDMs[i];
    mdm = mdm - mdm / period + minusDMs[i];
    pushDx();
  }
  if (dxs.length < period) return null;
  let adx = dxs.slice(0, period).reduce((a, b) => a + b, 0) / period;
  for (let i = period; i < dxs.length; i++) {
    adx = (adx * (period - 1) + dxs[i]) / period;
  }
  const lastTr = tr, lastPdm = pdm, lastMdm = mdm;
  const pdi = lastTr > 0 ? (100 * lastPdm) / lastTr : 0;
  const mdi = lastTr > 0 ? (100 * lastMdm) / lastTr : 0;
  return { adx, plusDI: pdi, minusDI: mdi };
}

export interface BollingerResult { middle: number; upper: number; lower: number; width: number; percentB: number }

export function bollinger(closes: number[], period = 20, mult = 2): BollingerResult | null {
  if (closes.length < period) return null;
  const win = closes.slice(-period);
  const mid = win.reduce((a, b) => a + b, 0) / period;
  const variance = win.reduce((a, b) => a + (b - mid) * (b - mid), 0) / period;
  const sd = Math.sqrt(variance);
  const upper = mid + mult * sd;
  const lower = mid - mult * sd;
  const width = mid !== 0 ? (upper - lower) / mid : 0;
  const last = closes[closes.length - 1];
  const span = upper - lower;
  const percentB = span !== 0 ? (last - lower) / span : 0.5;
  return { middle: mid, upper, lower, width, percentB };
}

/** صدک عرض بولینگر نسبت به تاریخچهٔ اخیر عرض (0..100) — برای Regime نوسان */
export function bbWidthPercentile(candles: Candle[], period = 20, mult = 2, history = 120): number | null {
  if (candles.length < period + 30) return null;
  const widths: number[] = [];
  const closes = candles.map((c) => c.close);
  const start = Math.max(period, closes.length - history);
  for (let i = start; i <= closes.length; i++) {
    const bb = bollinger(closes.slice(0, i), period, mult);
    if (bb) widths.push(bb.width);
  }
  if (widths.length < 30) return null;
  const current = widths[widths.length - 1];
  const below = widths.filter((w) => w <= current).length;
  return (below / widths.length) * 100;
}

/** انحراف معیار بازده لگاریتمی ×100 برای پنجرهٔ اخیر */
export function historicalVolatility(candles: Candle[], lookback = 20): number | null {
  if (candles.length < lookback + 1) return null;
  const rets: number[] = [];
  for (let i = candles.length - lookback; i < candles.length; i++) {
    if (candles[i - 1].close <= 0 || candles[i].close <= 0) return null;
    rets.push(Math.log(candles[i].close / candles[i - 1].close));
  }
  const mean = rets.reduce((a, b) => a + b, 0) / rets.length;
  const variance = rets.reduce((a, b) => a + (b - mean) * (b - mean), 0) / (rets.length - 1);
  return Math.sqrt(variance) * 100;
}

/** نسبت نوسان کوتاه‌مدت به بلندمدت (انبساط/انقباض نوسان) */
export function volatilityRatio(candles: Candle[], shortLb = 12, longLb = 60): number | null {
  const shortV = historicalVolatility(candles, shortLb);
  const longV = historicalVolatility(candles, longLb);
  if (shortV === null || longV === null || longV === 0) return null;
  return shortV / longV;
}

/** Rate of Change ٪ */
export function roc(closes: number[], period = 9): number | null {
  if (closes.length < period + 1) return null;
  const past = closes[closes.length - 1 - period];
  if (past <= 0) return null;
  return ((closes[closes.length - 1] - past) / past) * 100;
}

export interface MaxDrawdownResult { maxDrawdown: number; peak: number; final: number }

export function maxDrawdown(pnlUnits: number[]): MaxDrawdownResult {
  let eq = 0, peak = 0, dd = 0;
  for (const x of pnlUnits) {
    eq += x;
    if (eq > peak) peak = eq;
    if (peak - eq > dd) dd = peak - eq;
  }
  return { maxDrawdown: dd, peak, final: eq };
}

export function sharpeRatio(returns: number[]): number | null {
  if (returns.length < 5) return null;
  const mean = returns.reduce((a, b) => a + b, 0) / returns.length;
  const variance = returns.reduce((a, b) => a + (b - mean) * (b - mean), 0) / (returns.length - 1);
  const sd = Math.sqrt(variance);
  if (sd === 0) return null;
  return mean / sd;
}

export function sortinoRatio(returns: number[]): number | null {
  if (returns.length < 5) return null;
  const mean = returns.reduce((a, b) => a + b, 0) / returns.length;
  const downside = returns.filter((r) => r < 0);
  if (downside.length === 0) return null;
  const dd = Math.sqrt(downside.reduce((a, b) => a + b * b, 0) / downside.length);
  if (dd === 0) return null;
  return mean / dd;
}
