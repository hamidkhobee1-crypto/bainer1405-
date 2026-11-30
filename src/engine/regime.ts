/**
 * Market Regime Detection (v4.0.0) — §4.2 مأموریت.
 *
 * رژیم بازار فقط با قواعد قطعی و قابل‌تست تعیین می‌شود؛ هر رژیم یک «استراتژی مجاز» دارد
 * و Decision Engine اجازهٔ فعال‌سازی استراتژی ناهم‌خوان (مثلاً روندی در رنج) را نمی‌دهد.
 *
 * سلسله‌مراتب تصمیم: نوسان غیرعادی > شکست > بازگشت > روند > رنج > ناپایدار
 */

import type { Candle } from '../types/trading';
import { adxWilder, atrWilder, bbWidthPercentile, bollinger, emaSeries, historicalVolatility, rsiWilder, volatilityRatio } from './indicators';
import { detectStructure, type StructureResult } from './structure';

export type MarketRegime =
  | 'STRONG_BULL' | 'WEAK_BULL' | 'STRONG_BEAR' | 'WEAK_BEAR'
  | 'RANGE' | 'HIGH_VOL' | 'LOW_VOL' | 'BREAKOUT' | 'REVERSAL' | 'UNSTABLE';

export interface RegimeMetrics {
  adx: number | null;
  plusDI: number | null;
  minusDI: number | null;
  ema20: number | null;
  ema50: number | null;
  ema200: boolean; // alignment محاسبه شد؟
  alignment: 'bull' | 'bear' | 'mixed' | 'insufficient';
  emaSlopeAtr: number | null;
  bbWidthPct: number | null;
  volRatio: number | null;
  rsi14: number | null;
  atr: number | null;
  atrPctOfPrice: number | null;
}

export interface RegimeResult {
  label: MarketRegime;
  secondary: MarketRegime | null;
  metrics: RegimeMetrics;
  /** 0..100 — قدرت شواهد پشت برچسب (برای UI و وزن‌دهی) */
  confidence: number;
  /** استراتژی‌های مجاز در این رژیم */
  allowedStrategies: Array<'trend' | 'reversal' | 'range'>;
  note: string;
  structure: StructureResult;
}

export const REGIME_LABEL_FA: Record<MarketRegime, string> = {
  STRONG_BULL: 'روند صعودی قوی',
  WEAK_BULL: 'روند صعودی ضعیف',
  STRONG_BEAR: 'روند نزولی قوی',
  WEAK_BEAR: 'روند نزولی ضعیف',
  RANGE: 'بازار رنج / محدوده',
  HIGH_VOL: 'نوسان بالا',
  LOW_VOL: 'نوسان پایین',
  BREAKOUT: 'شکست / Breakout',
  REVERSAL: 'بازگشت / Reversal',
  UNSTABLE: 'بازار ناپایدار',
};

const ATR_DEAD_RATIO = 0.15; // ATR < 15٪ قیمت × ضریب → نوسان مرده (برچسب LOW_VOL در کنار سایر شواهد)

/**
 * تشخیص رژیم — ورودی فقط کندل‌های بسته‌شده.
 */
export function detectRegime(candles: Candle[]): RegimeResult {
  const closes = candles.map((c) => c.close);
  const structure = detectStructure(candles);

  const adx = adxWilder(candles, 14);
  const atr = atrWilder(candles, 14);
  const bbPct = bbWidthPercentile(candles, 20, 2, 120);
  const volRatio = volatilityRatio(candles, 12, 60);
  const rsi14 = rsiWilder(closes, 14);
  const hv = historicalVolatility(candles, 20);
  const e20 = emaSeries(closes, 20);
  const e50 = emaSeries(closes, 50);
  const price = closes[closes.length - 1];

  const ema20 = e20 ? e20[e20.length - 1] : null;
  const ema50 = e50 ? e50[e50.length - 1] : null;

  // تراز EMA20/50 + موقعیت قیمت نسبت به آن‌ها
  let alignment: RegimeMetrics['alignment'] = 'insufficient';
  if (ema20 !== null && ema50 !== null) {
    const bull = ema20 > ema50 && price > ema20;
    const bear = ema20 < ema50 && price < ema20;
    alignment = bull ? 'bull' : bear ? 'bear' : 'mixed';
  }

  // شیب نرمال‌شدهٔ EMA20 با ATR (واحد: ATR به ازای هر کندل)
  let emaSlopeAtr: number | null = null;
  if (e20 && e20.length > 8 && atr && atr > 0) {
    const n = e20.length;
    const slope = (e20[n - 1] - e20[n - 6]) / 5; // ۵ کندل اخیر
    emaSlopeAtr = slope / atr;
  }

  const last = candles[candles.length - 1];
  const atrPct = price > 0 && atr !== null ? (atr / price) * 100 : null;

  const metrics: RegimeMetrics = {
    adx: adx ? Number(adx.adx.toFixed(1)) : null,
    plusDI: adx ? Number(adx.plusDI.toFixed(1)) : null,
    minusDI: adx ? Number(adx.minusDI.toFixed(1)) : null,
    ema20: ema20 !== null ? Number(ema20.toFixed(candles.length ? 8 : 8)) : null,
    ema50: ema50 !== null ? Number(ema50.toFixed(8)) : null,
    ema200: e50 !== null,
    alignment,
    emaSlopeAtr: emaSlopeAtr !== null ? Number(emaSlopeAtr.toFixed(3)) : null,
    bbWidthPct: bbPct !== null ? Number(bbPct.toFixed(0)) : null,
    volRatio: volRatio !== null ? Number(volRatio.toFixed(2)) : null,
    rsi14: rsi14 !== null ? Number(rsi14.toFixed(1)) : null,
    atr: atr !== null ? Number(atr.toFixed(8)) : null,
    atrPctOfPrice: atrPct !== null ? Number(atrPct.toFixed(3)) : null,
  };

  // ---- قواعد به‌ترتیب اولویت ----

  // ۰) ناپایداری: شواهد متناقض شدید (ADX بالا ولی تراز خلاف جهت DIها، یا RSI بی‌ثبات)
  const diDir: 'bull' | 'bear' | null =
    adx && adx.plusDI > adx.minusDI * 1.15 ? 'bull' : adx && adx.minusDI > adx.plusDI * 1.15 ? 'bear' : null;
  const unstable =
    adx !== null && adx.adx >= 20 && diDir !== null && alignment !== 'insufficient' &&
    ((diDir === 'bull' && alignment === 'bear') || (diDir === 'bear' && alignment === 'bull'));

  // ۱) نوسان غیرعادی
  const highVol = (bbPct !== null && bbPct >= 92) || (volRatio !== null && volRatio >= 1.9);
  const lowVol = (bbPct !== null && bbPct <= 10) || (volRatio !== null && volRatio <= 0.45) ||
    (atrPct !== null && atrPct < ATR_DEAD_RATIO * 0.5);

  // ۲) شکست: انقباض اخیر + انبساط فعلی + عبور از سقف/کف ۵۰ کندل
  let breakout: null | 'up' | 'down' = null;
  if (candles.length >= 60) {
    const win50 = candles.slice(-51, -1);
    const hh = Math.max(...win50.map((c) => c.high));
    const ll = Math.min(...win50.map((c) => c.low));
    const rangeNow = last.high - last.low;
    const compressed = bbPct !== null && bbPct <= 30;
    if (compressed && atr && rangeNow > 1.5 * atr) {
      if (last.close > hh) breakout = 'up';
      else if (last.close < ll) breakout = 'down';
    }
  }

  // ۳) بازگشت: تغییر ساختار + واژگونی مومنتوم
  const reversal =
    structure.choch !== null &&
    ((structure.choch === 'bull' && rsi14 !== null && rsi14 < 62 && (volRatio === null || volRatio < 1.9)) ||
      (structure.choch === 'bear' && rsi14 !== null && rsi14 > 38 && (volRatio === null || volRatio < 1.9)));

  // ۴) روند: ADX + تراز EMA + جهت DI هم‌سو
  let trend: null | 'bull' | 'bear' = null;
  let trendStrength: 'strong' | 'weak' = 'weak';
  if (adx !== null && adx.adx >= 22 && alignment !== 'insufficient' && alignment !== 'mixed') {
    if ((alignment === 'bull' && (!diDir || diDir === 'bull')) || (alignment === 'bear' && (!diDir || diDir === 'bear'))) {
      trend = alignment;
      trendStrength = adx.adx >= 30 && Math.abs(metrics.emaSlopeAtr ?? 0) >= 0.15 ? 'strong' : 'weak';
    }
  }

  let label: MarketRegime;
  let secondary: MarketRegime | null = null;
  let confidence = 55;
  let allowedStrategies: RegimeResult['allowedStrategies'];

  if (highVol) {
    label = 'HIGH_VOL';
    confidence = 75;
    secondary = trend === 'bull' ? 'STRONG_BULL' : trend === 'bear' ? 'STRONG_BEAR' : null;
    allowedStrategies = ['reversal'];
  } else if (breakout !== null) {
    label = 'BREAKOUT';
    confidence = 72;
    secondary = breakout === 'up' ? 'STRONG_BULL' : 'STRONG_BEAR';
    allowedStrategies = ['trend'];
  } else if (unstable) {
    label = 'UNSTABLE';
    confidence = 60;
    secondary = null;
    allowedStrategies = [];
  } else if (reversal) {
    label = 'REVERSAL';
    confidence = 68;
    secondary = structure.choch === 'bull' ? 'WEAK_BULL' : 'WEAK_BEAR';
    allowedStrategies = ['reversal'];
  } else if (trend !== null) {
    if (trend === 'bull') {
      label = trendStrength === 'strong' ? 'STRONG_BULL' : 'WEAK_BULL';
    } else {
      label = trendStrength === 'strong' ? 'STRONG_BEAR' : 'WEAK_BEAR';
    }
    confidence = trendStrength === 'strong' ? 82 : 66;
    secondary = highVol ? 'HIGH_VOL' : lowVol ? 'LOW_VOL' : null;
    allowedStrategies = ['trend'];
    if (lowVol) allowedStrategies.push('range');
  } else if (lowVol) {
    label = 'LOW_VOL';
    confidence = 63;
    secondary = alignment === 'bull' ? 'WEAK_BULL' : alignment === 'bear' ? 'WEAK_BEAR' : null;
    allowedStrategies = ['range'];
  } else {
    label = 'RANGE';
    confidence = 58;
    secondary = null;
    allowedStrategies = ['range', 'reversal'];
  }

  const note = `${REGIME_LABEL_FA[label]} · ADX ${metrics.adx ?? '—'} · تراز ${alignmentFa(alignment)} · BBW صدک ${metrics.bbWidthPct ?? '—'}٪ · نسبت نوسان ${metrics.volRatio ?? '—'}`;

  return { label, secondary, metrics, confidence, allowedStrategies, note, structure };
}

function alignmentFa(a: RegimeMetrics['alignment']): string {
  return a === 'bull' ? 'صعودی' : a === 'bear' ? 'نزولی' : a === 'mixed' ? 'مخلوط' : 'نامشخص';
}

/** آیا رژیم با نوع استراتژی سازگار است؟ */
export function regimeAllowsStrategy(regime: RegimeResult, strategy: 'trend' | 'reversal' | 'range'): boolean {
  return regime.allowedStrategies.includes(strategy);
}
