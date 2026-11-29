/**
 * projection.ts — منبع واحد حقیقتِ پروژکسیون چارت (v2.12.0)
 *
 * پیش از این نسخه، ریاضیاتِ ورود/هدف/مخروط فقط داخل BezierNeonOverlay بود؛
 * با ورود چارت دقیق TvLiveChart (موتور رسم lightweight-charts) هر دو لایه باید
 * «همان یک» پروژکشن را بکشند تا نشان «CALL 83% → هدف» با مخروط چارت همیشه
 * یکی باشد. این فایل فقط لایهٔ نمایش است — هیچ عددی اینجا ساخته نمی‌شود؛
 * جهت و اطمینان از خروجی رسمی موتور (QuantPrediction) می‌آید و صرفاً
 * بر پایهٔ ATR14 واقعی همان کندل‌ها مقیاس‌بندی می‌شود.
 *
 * صداقت: برای WAIT هدف == ورود می‌ماند و مخروط متقارنِ خنثی رسم می‌شود —
 * یعنی هیچ ادعای جهتی روی چارت وجود ندارد (سیگنال صادر نشده است).
 */
import { AssetConfig, Candle, QuantPrediction, SignalDirection } from '../types/trading';

/** ATR14 واقعی روی کندل‌های داده‌شده (Wildر ساده‌شدهٔ True Range) */
export function computeATR14(candles: Candle[]): number {
  if (candles.length < 2) return 0;
  const slice = candles.slice(-15);
  let trSum = 0;
  for (let i = 1; i < slice.length; i++) {
    const cur = slice[i];
    const prevClose = slice[i - 1].close;
    trSum += Math.max(
      cur.high - cur.low,
      Math.abs(cur.high - prevClose),
      Math.abs(cur.low - prevClose)
    );
  }
  return trSum / Math.max(1, slice.length - 1);
}

export interface ProjectionResult {
  direction: SignalDirection;
  confidence: number;
  /** لنگر ورود = بستهٔ آخرین کندل واقعی (نقطهٔ شروع مخروط) */
  open: number;
  /** بستهٔ پروژکشن‌شدهٔ کندل بعدی — هدف نشان چارت */
  targetClose: number;
  projHigh: number;
  projLow: number;
  zoneTop: number;
  zoneBottom: number;
  safeAtr: number;
  /** ۰٫۲۲ تا ۱ — شدت بصری بر پایهٔ اطمینان + لبهٔ امتیاز موتور */
  intensity: number;
  fisherVal: number;
  atrRatio: number;
  entryLabel: string;
  targetPriceLabel: string;
  atrLabel: string;
}

/**
 * پروژکشن کندل بعدی از خروجی رسمی موتور + ATR14 کندل‌های واقعی.
 * خروجی null یعنی «چیزی برای کشیدن نیست» (بدون پیش‌بینی یا کندل ناکافی).
 */
export function computeProjection(
  asset: AssetConfig,
  candles: Candle[],
  prediction: QuantPrediction
): ProjectionResult | null {
  if (candles.length < 2) return null;

  const last = candles[candles.length - 1];
  const atr14 = computeATR14(candles);
  const safeAtr = Math.max(atr14, last.close * asset.volatility * 0.8);

  const direction = prediction.direction;
  const confidence = prediction.confidence;
  const scoreDiff = Math.abs(prediction.callScore - prediction.putScore);

  const confNorm = Math.min(1, Math.max(0, (confidence - 50) / 36));
  const edgeNorm = Math.min(1, scoreDiff / 45);
  const intensity = Math.min(1, Math.max(0.22, confNorm * 0.65 + edgeNorm * 0.35));

  const atrLayer = prediction.layers.find((l) => l.id === 'atr');
  const atrRatio = atrLayer ? parseFloat(atrLayer.metricValue) || 1 : 1;

  const fisherLayer = prediction.layers.find((l) => l.id === 'fisher');
  const fisherVal = fisherLayer ? parseFloat(fisherLayer.metricValue) || 0 : 0;

  const open = last.close;
  const strength = 0.48 + intensity * 0.62;
  let targetClose = open;
  let projHigh = open + safeAtr * 0.22;
  let projLow = open - safeAtr * 0.22;

  if (direction === 'CALL') {
    targetClose = open + safeAtr * strength;
    projHigh = targetClose + safeAtr * 0.28;
    projLow = open - safeAtr * 0.16;
  } else if (direction === 'PUT') {
    targetClose = open - safeAtr * strength;
    projLow = targetClose - safeAtr * 0.28;
    projHigh = open + safeAtr * 0.16;
  }

  const zoneTop = projHigh + safeAtr * 0.14;
  const zoneBottom = projLow - safeAtr * 0.14;

  const fmt = (v: number) =>
    v.toLocaleString('en-US', {
      minimumFractionDigits: asset.decimals,
      maximumFractionDigits: asset.decimals,
    });

  return {
    direction,
    confidence,
    open,
    targetClose,
    projHigh,
    projLow,
    zoneTop,
    zoneBottom,
    safeAtr,
    intensity,
    fisherVal,
    atrRatio,
    entryLabel: fmt(open),
    targetPriceLabel: fmt(targetClose),
    atrLabel: `ATR14: ${safeAtr.toFixed(asset.decimals)} · Intensity ${Math.round(
      intensity * 100
    )}%`,
  };
}
