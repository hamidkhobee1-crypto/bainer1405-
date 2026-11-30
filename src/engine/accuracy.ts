/**
 * accuracy.ts — مدار دقت تفکیک‌شده بر اساس تایم‌فریم (v3.0.0)
 *
 * ریشهٔ شکایت «سیگنال‌های ارسالی دقت ندارد»: عدد اطمینانِ اعلامی فقط از جمع
 * بونوس‌های لایه‌ها ساخته می‌شد (سقف ۹۲) و به دقتِ واقعی هیچ نسبتی نداشت —
 * زنده: اطمینان ۸۴-۸۸٪ اعلام می‌شد در حالی که برد واقعی ۳۳٪ بود.
 *
 * این ماژول سه قانون داده‌محور را روی عدد نهایی اعمال می‌کند:
 *  ۱) کالیبراسیون اطمینان: نصفِ شکافِ (اعلامی − بردِ واقعی Walk-Forward) از عدد
 *     اعلامی کم می‌شود → عددی که کاربر می‌بیند دیگر باد نمی‌کند.
 *  ۲) جریمهٔ آستانه: اگر شکاف > ۸ واحد باشد، آستانهٔ صدور هم به‌اندازهٔ نصف
 *     شکاف (سقف +۱۰) بالا می‌رود → صادرهِ فقط با اطمینانِ واقعاً پشتوانه‌دار.
 *  ۳) ترمز سخت دقت:
 *     - Walk-Forward: اگر سقفِ بازهٔ اطمینان ۹۵٪ بردِ اثبات‌شده < ۵۵٪ باشد
 *       (از نظر آماری زیر سکه‌انداز) → صدور متوقف.
 *     - زنده: اگر بردِ N سیگنالِ اخیرِ تسویه‌شده < ۴۵٪ باشد → صدور متوقف.
 *
 * فلسفهٔ گیت‌ها حفظ شده: نبودِ داده = fail-open (هیچ تغییری)، ولی *وجودِ*
 * دادهٔ بد = ترمز صادق با دلیل شفاف — نه جعل سیگنال، نه WAITِ بی‌توضیح.
 */

import type { WalkForwardResult } from './walkforward';
import type { SignalPeriod, SignalRecord } from '../types/trading';

export interface AccuracyContext {
  /** نمونه‌های تسویه‌شدهٔ Walk-Forward (همان دارایی و تایم‌فریم) */
  wfEvaluated: number;
  /** برد واقعی Walk-Forward (٪) */
  wfHitRatePct: number;
  /** سقف بازهٔ اطمینان ۹۵٪ بوت‌استرپ (٪) — بالاترین بردِ «قابل ادعا» */
  wfCiHighPct: number;
  /** میانگین اطمینانِ اعلامی در Walk-Forward (٪) */
  wfAvgConfidencePct: number;
  /** سیگنال‌های تسویه‌شدهٔ زندهٔ همان تایم‌فریم (دارایی، وگرنه سبد همان تایم‌فریم) */
  liveSettled: number;
  /** برد واقعی زنده (٪) */
  liveWinRatePct: number;
  /** دامنهٔ دقتِ زنده: 'asset' | 'portfolio' | 'none' */
  liveScope: 'asset' | 'portfolio' | 'none';
}

export interface AccuracyVerdict {
  /** عدد اطمینانِ نهایی (کالیبره‌شده) — همان چیزی که نمایش و ذخیره می‌شود */
  calibratedConfidence: number;
  /** جریمهٔ آستانهٔ صدور (به effectiveThreshold اضافه می‌شود) */
  thresholdSurcharge: number;
  /** بلوک سخت (ترمز دقت) — اگر پر باشد، تصمیم WAIT می‌شود */
  blockReason?: string;
  /** خط شفافیت برای دلایل/یادداشت‌ها */
  notes: string[];
}

export const ACCURACY_MIN_WF_SAMPLES = 20;
export const ACCURACY_MIN_LIVE_SAMPLES = 10;
export const ACCURACY_LIVE_FLOOR_PCT = 45;
export const ACCURACY_CI_HIGH_FLOOR_PCT = 55;
export const ACCURACY_GAP_SURCHARGE_MIN = 8;

/** ساخت کانتکست دقت از Walk-Forward و تاریخچهٔ زندهٔ همان دارایی و تایم‌فریم */
export function buildAccuracyContext(
  wf: WalkForwardResult | null | undefined,
  settledSignals: SignalRecord[],
  assetId: string,
  tf: SignalPeriod = '5m'
): AccuracyContext | null {
  // فقط رکوردهای تسویه‌شدهٔ قطعی (WIN/LOSS) — TIE و PENDING بی‌طرف‌اند
  const settled = settledSignals.filter((s) => (s.status === 'WIN' || s.status === 'LOSS') && (s.tf ?? '5m') === tf);
  const assetSettled = settled.filter((s) => s.assetId === assetId);
  const recent = (arr: SignalRecord[], n: number) =>
    [...arr].sort((a, b) => b.candleCloseTime - a.candleCloseTime).slice(0, n);

  let liveSettled = 0;
  let liveWinRatePct = 0;
  let liveScope: AccuracyContext['liveScope'] = 'none';
  const pool =
    assetSettled.length >= ACCURACY_MIN_LIVE_SAMPLES
      ? { arr: assetSettled, scope: 'asset' as const }
      : settled.length >= ACCURACY_MIN_LIVE_SAMPLES
      ? { arr: recent(settled, 12), scope: 'portfolio' as const }
      : null;
  if (pool) {
    liveSettled = pool.arr.length;
    liveWinRatePct = (pool.arr.filter((s) => s.status === 'WIN').length / liveSettled) * 100;
    liveScope = pool.scope;
  }

  if (!wf || wf.evaluated < ACCURACY_MIN_WF_SAMPLES) {
    // دادهٔ Walk-Forward معنادار نیست؛ اگر دقت زنده هم معنادار نیست، هیچ مداخله‌ای نکن
    if (!pool) return null;
    return {
      wfEvaluated: 0,
      wfHitRatePct: 0,
      wfCiHighPct: 0,
      wfAvgConfidencePct: 0,
      liveSettled,
      liveWinRatePct,
      liveScope,
    };
  }
  return {
    wfEvaluated: wf.evaluated,
    wfHitRatePct: wf.hitRatePct,
    wfCiHighPct: wf.ciHighPct,
    wfAvgConfidencePct: wf.avgConfidence,
    liveSettled,
    liveWinRatePct,
    liveScope,
  };
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/**
 * اعمال مدار دقت روی اطمینانِ تعدیل‌شدهٔ گیت‌کیپر.
 * effThreshold: آستانهٔ مؤثرِ فعلی (از thresholdInfo موتور) برای اعمال جریمه.
 */
export function applyAccuracyCircuit(
  adjustedConfidence: number,
  acc: AccuracyContext | null | undefined,
  effThreshold: number
): AccuracyVerdict {
  const notes: string[] = [];
  if (!acc) {
    return { calibratedConfidence: adjustedConfidence, thresholdSurcharge: 0, notes };
  }

  let calibrated = adjustedConfidence;
  let surcharge = 0;

  // ۱+۲) کالیبراسیون Walk-Forward
  if (acc.wfEvaluated >= ACCURACY_MIN_WF_SAMPLES) {
    const gap = acc.wfAvgConfidencePct - acc.wfHitRatePct; // مثبت = اعلامی بیش از واقعیت
    if (gap > 0) {
      calibrated = Math.round(adjustedConfidence - gap * 0.5);
      calibrated = clamp(calibrated, 50, 92);
    }
    if (gap > ACCURACY_GAP_SURCHARGE_MIN) {
      surcharge = Math.min(10, Math.ceil(gap / 2));
    }
    notes.push(
      `کالیبراسیون دقت (Walk-Forward ${acc.wfEvaluated} معامله): برد واقعی ${acc.wfHitRatePct.toFixed(0)}٪ در برابر اعلامیِ میانگین ${acc.wfAvgConfidencePct.toFixed(0)}٪`
    );
    if (acc.wfCiHighPct < ACCURACY_CI_HIGH_FLOOR_PCT) {
      return {
        calibratedConfidence: calibrated,
        thresholdSurcharge: surcharge,
        blockReason: `ترمز دقت Walk-Forward: بردِ اثبات‌شدهٔ ${acc.wfHitRatePct.toFixed(0)}٪ (سقف بازهٔ اطمینان ${acc.wfCiHighPct.toFixed(0)}٪) زیر مرز ${ACCURACY_CI_HIGH_FLOOR_PCT}٪ است — صدور سیگنال تا بازگشت دقت متوقف شد`,
        notes,
      };
    }
  }

  // ۳) ترمز دقت زنده
  if (acc.liveSettled >= ACCURACY_MIN_LIVE_SAMPLES && acc.liveWinRatePct < ACCURACY_LIVE_FLOOR_PCT) {
    const scopeFa = acc.liveScope === 'asset' ? 'این دارایی' : 'کل سبد';
    return {
      calibratedConfidence: calibrated,
      thresholdSurcharge: surcharge,
      blockReason: `ترمز دقت زنده: بردِ ${acc.liveSettled} سیگنالِ اخیرِ ${scopeFa} برابر ${acc.liveWinRatePct.toFixed(0)}٪ است (زیر مرز ${ACCURACY_LIVE_FLOOR_PCT}٪) — صدور تا بازگشت دقت متوقف شد`,
      notes,
    };
  }

  // جریمهٔ آستانه: اگر عدد کالیبره‌شده نتواند آستانهٔ + جریمه را پاس کند، صادره ممنوع
  const required = effThreshold + surcharge;
  if (surcharge > 0 && calibrated < required) {
    notes.push(
      `جریمهٔ شکاف کالیبراسیون: آستانهٔ مؤثر ${required}٪ شد (اعلامیِ کالیبره‌شدهٔ ${calibrated}٪ نرسید — WAIT)`
    );
    return {
      calibratedConfidence: calibrated,
      thresholdSurcharge: surcharge,
      blockReason: `جریمهٔ شکاف کالیبراسیون: اطمینان کالیبره‌شدهٔ ${calibrated}٪ به آستانهٔ مؤثرِ ${required}٪ (پایهٔ ${effThreshold}٪ + جریمهٔ شکاف ${surcharge}) نرسید — سیگنال صادر نشد`,
      notes,
    };
  }
  if (surcharge > 0) {
    notes.push(`جریمهٔ شکاف کالیبراسیون: آستانهٔ مؤثر ${effThreshold}٪ → ${required}٪`);
  }

  return { calibratedConfidence: calibrated, thresholdSurcharge: surcharge, notes };
}
