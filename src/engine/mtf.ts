/**
 * Multi-Timeframe Confirmation Engine (v4.0.0) — §5 مأموریت.
 *
 * قوانین سخت:
 *  ۱) هر تایم‌فریم فقط با کندل‌های «بسته‌شدهٔ خودش» تحلیل می‌شود (کندل باز حذف).
 *  ۲) دادهٔ هر تایم‌فریم مستقل اعتبارسنجی می‌شود؛ تایم‌فریم‌ها هرگز با هم مخلوط نمی‌شوند.
 *  ۳) تعارض بین تایم‌فریم‌ها در امتیاز و گزارش سیگنال ثبت می‌شود.
 *  ۴) وزن تایم‌فریم بالاتر بسته به «نوع استراتژی» متفاوت است (روندی: HTF سنگین‌تر؛
 *     بازگشتی: LTF سنگین‌تر).
 */

import type { Candle, SignalPeriod } from '../types/trading';
import { adxWilder, macd, rsiWilder } from './indicators';
import { detectStructure } from './structure';

export type MtfKey = '1m' | '5m' | '15m' | '1h';

export interface MtfFrameVerdict {
  tf: MtfKey;
  available: boolean;
  closedCandles: number;
  trend: 'up' | 'down' | 'flat' | 'unknown';
  structure: 'up' | 'down' | 'range' | 'unknown';
  momentum: 'bull' | 'bear' | 'neutral';
  rsi14: number | null;
  adx14: number | null;
  macdHist: number | null;
  vote: 'agree' | 'disagree' | 'neutral';
  weight: number;
  note: string;
}

export interface MtfResult {
  verdicts: MtfFrameVerdict[];
  agree: number;
  disagree: number;
  neutral: number;
  /** −100..100 — امتیاز هم‌سویی وزن‌دار با جهت کاندید */
  alignmentScore: number;
  /** تعارض جدی؟ (روند HTF خلاف کاندید در استراتژی روندی) */
  hardConflict: boolean;
  conflicts: string[];
  strategyType: 'trend' | 'reversal' | 'range';
  report: string[];
}

export const MTF_TF_MS: Record<MtfKey, number> = {
  '1m': 60_000, '5m': 300_000, '15m': 900_000, '1h': 3_600_000,
};

/** وزن رأی هر تایم‌فریم به تفکیک نوع استراتژی (نسخه‌بندی‌شده — v4.0.0) */
export const MTF_WEIGHTS: Record<Exclude<MtfKey, '1m'> | '1m', Record<MtfResult['strategyType'], number>> = {
  '1m': { trend: 0.5, reversal: 1.5, range: 1 },
  '5m': { trend: 1.5, reversal: 2, range: 2 },
  '15m': { trend: 2.5, reversal: 1.5, range: 2 },
  '1h': { trend: 2, reversal: 1, range: 1 },
};

/**
 * تحلیل یک تایم‌فریم به‌صورت مستقل — فقط کندل‌های بسته‌شده.
 * closedUntil: کندلی که بسته‌شدنش بعد از closedUntil است حذف می‌شود.
 */
function analyzeFrame(
  tf: MtfKey,
  raw: Candle[] | undefined,
  candidateDir: 'CALL' | 'PUT',
  strategyType: MtfResult['strategyType'],
  closedUntilMs: number
): MtfFrameVerdict {
  const weight = MTF_WEIGHTS[tf][strategyType];
  const empty: MtfFrameVerdict = {
    tf, available: false, closedCandles: 0, trend: 'unknown', structure: 'unknown',
    momentum: 'neutral', rsi14: null, adx14: null, macdHist: null,
    vote: 'neutral', weight,
    note: `${tf}: داده در دسترس نیست — رأی خنثی`,
  };
  if (!raw || raw.length < 60) return empty;

  // فقط کندل‌های بسته‌شده (زمان بسته‌شدن ≤ closedUntilMs)
  const closed = raw.filter((c) => c.time + MTF_TF_MS[tf] <= closedUntilMs);
  if (closed.length < 60) {
    return { ...empty, note: `${tf}: ${closed.length} کندل بسته‌شده (کمتر از حداقل ۶۰) — رأی خنثی` };
  }

  const closes = closed.map((c) => c.close);
  const last = closed[closed.length - 1];
  const prev = closed[Math.max(0, closed.length - 6)];
  const drift = prev.close > 0 ? (last.close - prev.close) / prev.close : 0;
  const adx = adxWilder(closed, 14);
  const rsi14 = rsiWilder(closes, 14);
  const md = macd(closes, 12, 26, 9);
  const structure = detectStructure(closed, 2);

  // جهت: ترکیب جهت‌گیری ساختاری + شیب ۵کندلی + فاصلهٔ MACD
  let trend: MtfFrameVerdict['trend'] = 'flat';
  const slopeUp = drift > 0.0006;
  const slopeDown = drift < -0.0006;
  if (structure.trend === 'up' && (slopeUp || (md ? md.histogram > 0 : false))) trend = 'up';
  else if (structure.trend === 'down' && (slopeDown || (md ? md.histogram < 0 : false))) trend = 'down';
  else if (slopeUp && (adx ? adx.adx >= 22 : false)) trend = 'up';
  else if (slopeDown && (adx ? adx.adx >= 22 : false)) trend = 'down';

  const momentum: MtfFrameVerdict['momentum'] =
    rsi14 === null ? 'neutral'
    : rsi14 > 56 ? 'bull'
    : rsi14 < 44 ? 'bear'
    : md ? (md.histogram > 0 ? 'bull' : md.histogram < 0 ? 'bear' : 'neutral')
    : 'neutral';

  const need = candidateDir === 'CALL' ? 'up' : 'down';
  const against = candidateDir === 'CALL' ? 'down' : 'up';
  const vote: MtfFrameVerdict['vote'] = trend === need ? 'agree' : trend === against ? 'disagree' : 'neutral';

  const trendFa = trend === 'up' ? 'صعودی' : trend === 'down' ? 'نزولی' : trend === 'flat' ? 'خنثی' : 'نامشخص';
  const voteFa = vote === 'agree' ? 'هم‌سو' : vote === 'disagree' ? 'مخالف' : 'خنثی';
  const note = `${tf}: روند ${trendFa} · ساختار ${structure.trend === 'up' ? 'صعودی' : structure.trend === 'down' ? 'نزولی' : 'رنج'} · RSI ${rsi14 !== null ? rsi14.toFixed(0) : '—'} · رأی ${voteFa} (وزن ${weight})`;

  return {
    tf, available: true, closedCandles: closed.length,
    trend, structure: structure.trend,
    momentum, rsi14: rsi14 !== null ? Number(rsi14.toFixed(1)) : null,
    adx14: adx ? Number(adx.adx.toFixed(1)) : null,
    macdHist: md ? Number(md.histogram.toFixed(6)) : null,
    vote, weight, note,
  };
}

/**
 * تأیید مولتی‌تایم‌فریمی برای کاندید CALL/PUT.
 * closedUntilMs = زمان بسته‌شدن آخرین کندل تایم‌فریم اصلی (همگام‌سازی قاب‌ها).
 */
export function mtfConfirm(
  frames: Partial<Record<MtfKey, Candle[]>>,
  candidateDir: 'CALL' | 'PUT',
  closedUntilMs: number,
  strategyType: MtfResult['strategyType'] = 'trend'
): MtfResult {
  const keys: MtfKey[] = ['1m', '5m', '15m', '1h'];
  const verdicts = keys.map((k) => analyzeFrame(k, frames[k], candidateDir, strategyType, closedUntilMs));

  let agree = 0, disagree = 0, neutral = 0;
  let signed = 0, totalWeight = 0;
  for (const v of verdicts) {
    if (!v.available) { neutral += 1; continue; }
    totalWeight += v.weight;
    if (v.vote === 'agree') { agree += 1; signed += v.weight; }
    else if (v.vote === 'disagree') { disagree += 1; signed -= v.weight; }
    else neutral += 1;
  }
  const alignmentScore = totalWeight > 0 ? Number(((signed / totalWeight) * 100).toFixed(0)) : 0;

  // تعارض سخت: در استراتژی روندی، 15m و 1h هر دو صریحاً مخالف باشند
  const conflicts: string[] = [];
  let hardConflict = false;
  const htf = verdicts.filter((v) => v.tf === '15m' || v.tf === '1h');
  if (strategyType === 'trend' && htf.length > 0 && htf.every((v) => v.vote === 'disagree')) {
    hardConflict = true;
    conflicts.push('روند تایم‌فریم‌های بالاتر (15m/1h) صریحاً خلاف جهت کاندید است — استراتژی روندی مجاز به ورود نیست');
  }
  if (disagree > agree && disagree >= 2) {
    conflicts.push(`${disagree} تایم‌فریم مخالف در برابر ${agree} هم‌سو — تعارض در گزارش ثبت شد`);
  }

  const report = verdicts.map((v) => v.note);
  return { verdicts, agree, disagree, neutral, alignmentScore, hardConflict, conflicts, strategyType, report };
}

/** گزارش فارسی جمع‌بندی MTF برای دلایل سیگنال */
export function mtfSummaryFa(mtf: MtfResult, candidateDir: 'CALL' | 'PUT'): string {
  const head = `MTF [${candidateDir}]: ${mtf.agree} هم‌سو / ${mtf.disagree} مخالف / ${mtf.neutral} خنثی · امتیاز هم‌سویی ${mtf.alignmentScore >= 0 ? '+' : ''}${mtf.alignmentScore}`;
  return mtf.conflicts.length > 0 ? `${head} — ${mtf.conflicts[0]}` : head;
}

/** یافتن زمان بسته‌شدن مشترک: بسته‌شدن آخرین کندل بسته‌شدهٔ سری اصلی */
export function closedUntilOf(candles: Candle[], tf: SignalPeriod): number {
  const tfMs = tf === '15m' ? 900_000 : 300_000;
  if (candles.length === 0) return 0;
  const last = candles[candles.length - 1];
  return last.time + tfMs;
}
