/**
 * waitReason.ts — توصیف شفاف عامل WAIT (v2.7.0)
 *
 * درخواست کاربر: «چرا فقط WAIT نمایش می‌دهد؟»
 * موتور ۱۶ گیت دارد و WAIT یعنی «حفظ سرمایه»؛ این ابزار عاملِ غالب WAIT را
 * به یک جملهٔ فارسی کوتاه + عدد دقیق شکاف تبدیل می‌کند تا کاربر ببیند
 * دقیقاً چه چیزی کم است — نه یک WAIT مبهم.
 * پایهٔ داده: probe_signal_rate.ts — توزیع واقعی عامل‌ها روی کندل‌های واقعی.
 */
import { QuantPrediction } from '../types/trading';
import { faDigits } from './fa';

export interface WaitFactor {
  /** برچسب کوتاه برای چیپ رادار */
  short: string;
  /** توضیح کامل برای کارت سیگنال و tooltip */
  detail: string;
  /** شدت نزدیکی به سیگنال (۰ دور، ۱ آماده) — برای رنگ */
  closeness: number;
}

const BLOCK_LABELS: Record<string, { short: string; detail: string }> = {
  volatility: {
    short: 'نوسان غیرعادی',
    detail: 'دروازهٔ نوسان ATR/StdDev: دامنهٔ حرکت خارج از الگوی سالم است — ریسک کندل دستکاری‌شده/خبری.',
  },
  'bbw-anomaly': {
    short: 'ناهنجاری نوسان',
    detail: 'عرض باندهای بولینگر به‌طور غیرعادی منبسط شده — احتمال حرکت انفجاری کاذب.',
  },
  'rsi-extreme': {
    short: 'اشباع RSI',
    detail: 'RSI در ناحیهٔ اشباع خرید/فروش — ریسک برگشت میانه پیش از ورود.',
  },
  'sr-meanrev': {
    short: 'برخورد به سطح کلیدی',
    detail: 'قیمت روی حمایت/مقاومت کلیدی است — فیلتر Mean Reversion اجازهٔ ورود در جهت خطر را نمی‌دهد.',
  },
  'ob-os-chase': {
    short: 'چیس در اشباع',
    detail: 'ورود در جهت اشباع با پروفایل حجم ناسازگار است — ریسک خرید سقف/فروش کف.',
  },
  'ob-os-unconfirmed': {
    short: 'بازگشت بدون تایید',
    detail: 'سیگنال بازگشتی از اشباع، بدون چرخش تأییدشدهٔ Fisher است.',
  },
  'flat-magnet': {
    short: 'بازار فلت',
    detail: 'قیمت فلت و چسبیده به EMA200 — احتمال ورود کاذب بالا؛ تا خروج از فلت WAIT.',
  },
  exhaustion: {
    short: 'اشباع روند',
    detail: 'حرکت پیوستهٔ بیش از حد — ریسک برگشت میانه در میانهٔ کندل.',
  },
  'live-chase': {
    short: 'ورود دیرهنگام',
    detail: 'کندل جاری بیش از حد در جهت سیگنال حرکت کرده — ورود دیر است.',
  },
};

export function describeWaitFactor(pred: QuantPrediction): WaitFactor {
  const ti = pred.thresholdInfo;
  if (!ti) {
    return {
      short: 'در انتظار هم‌گرایی',
      detail: 'شرط هم‌گرایی کامل لایه‌ها هنوز برقرار نیست.',
      closeness: 0.5,
    };
  }

  // ۱) بلوک‌های سخت — عامل غالب (~۵۲٪ از WAITها بر اساس دادهٔ واقعی)
  if (ti.hardBlocked) {
    const lbl = BLOCK_LABELS[ti.hardBlockKind ?? ''] ?? {
      short: 'بلوک سخت',
      detail: 'یکی از فیلترهای حفاظتی موتور فعال است.',
    };
    return { ...lbl, closeness: 0.25 };
  }

  // ۲) جهت پیشنهادی داشت اما آستانه‌گذاری نهایی WAIT داد
  if (ti.proposedDirection !== 'WAIT') {
    return {
      short: 'اطمینان زیر آستانهٔ نوسان',
      detail: `اطمینان خام موتور ${faDigits(ti.confidence)}٪ زیر آستانهٔ مؤثر ${faDigits(ti.effectiveThreshold)}٪ (سشن + سربار نوسان) — نوسان شدید خبری.`,
      closeness: 0.7,
    };
  }

  // ۳) شکاف‌های ساختاری — مرتب‌سازی بر اساس فاصلهٔ نسبی
  const layerGap = ti.minLayersRequired - ti.alignedLayers;
  const edgeGap = ti.minEdgeRequired - ti.scoreDiff;
  const confGap = ti.minConfRequired - ti.confidence;

  if (layerGap > 0) {
    return {
      short: `لایهٔ هم‌سو کم (${faDigits(ti.alignedLayers)} از ${faDigits(ti.minLayersRequired)})`,
      detail: `فقط ${faDigits(ti.alignedLayers)} لایه از ${faDigits(ti.minLayersRequired)} لایهٔ الزامی این سشن هم‌سو هستند — بیشترین عامل WAIT در کل بازار (۳۴٪ دادهٔ واقعی).`,
      closeness: Math.max(0.1, 1 - layerGap * 0.3),
    };
  }
  if (edgeGap > 0) {
    return {
      short: `لبهٔ امتیاز کم (${faDigits(ti.scoreDiff)} از ${faDigits(ti.minEdgeRequired)})`,
      detail: `اختلاف امتیاز CALL/PUT برابر ${faDigits(ti.scoreDiff)} است؛ حداقل ${faDigits(ti.minEdgeRequired)} امتیاز لازم است.`,
      closeness: Math.max(0.1, 1 - edgeGap / 20),
    };
  }
  if (confGap > 0) {
    return {
      short: `اطمینان خام زیر نصاب (${faDigits(ti.confidence)}٪ از ${faDigits(ti.minConfRequired)}٪)`,
      detail: `اطمینان خام موتور ${faDigits(ti.confidence)}٪ است؛ حد نصاب سشن ${faDigits(ti.minConfRequired)}٪. (عدد بزرگ کارت شامل پاداش/جریمهٔ گیت‌های بالادستی است)`,
      closeness: Math.max(0.1, 1 - confGap / 15),
    };
  }

  // ۴) کیفیت ستاپ — مومنتوم/روند/مرز رنج
  return {
    short: 'ستاپ ناتمام',
    detail: 'شرط‌های عددی برقرارند اما کیفیت پرایس‌اکشن (تایید روند/مرز رنج) هنوز کامل نیست.',
    closeness: 0.8,
  };
}
