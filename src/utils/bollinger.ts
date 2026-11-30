/**
 * bollinger.ts — منبع واحد حقیقتِ باند بولینگر (v2.14.0)
 *
 * پیش از این نسخه همین ریاضیات فقط داخل QuantPredictionChart («چارت دوم») بود؛
 * اکنون چارت زندهٔ TradingView (TvLiveChart) نیز دقیقاً همان BB (20, 2.2) را با
 * همین فرمول می‌کشد تا «همان المان‌های چارت دوم» — باند بولینگر، نوار اطلاعات و
 * هدف — روی هر دو چارت یکسان و قابل‌مقایسه باشند.
 * فقط لایهٔ نمایش؛ هیچ عددی اینجا ساخته یا اصلاح نمی‌شود.
 */
import { Candle } from '../types/trading';

export interface BollingerPoint {
  basis: number;
  upper: number;
  lower: number;
}

/** SMA(mean) ± mult·σ روی close — پنجرهٔ متحرک تا ۲۰ کندل آخر (population std) */
export function computeBollingerSeries(
  candles: Candle[],
  period = 20,
  mult = 2.2
): BollingerPoint[] {
  return candles.map((_, idx) => {
    const start = Math.max(0, idx - period + 1);
    const slice = candles.slice(start, idx + 1);
    const mean = slice.reduce((acc, c) => acc + c.close, 0) / slice.length;
    const variance =
      slice.reduce((acc, c) => acc + Math.pow(c.close - mean, 2), 0) / slice.length;
    const std = Math.sqrt(variance);
    return {
      basis: mean,
      upper: mean + mult * std,
      lower: mean - mult * std,
    };
  });
}
