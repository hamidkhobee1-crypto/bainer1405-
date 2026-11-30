/**
 * Data Quality Engine (v4.0.0) — §8 مأموریت.
 *
 * هیچ دادهٔ نامعتبری حق ورود به «پیش‌بینی رسمی» ندارد:
 *  - اعتبارسنجی timestamp/OHLC/گپ/تکراری/نمونهٔ پرت/کهنگی داده
 *  - دادهٔ synthetic فقط در حالت غیررسمی مجاز است و تسویه با آن ممنوع است.
 *  - خروجی همیشه گزارش کامل با issueهای شماره‌دار است (قابل ثبت در data_quality_events).
 */

import type { Candle, MarketDataSource } from '../types/trading';

export type DataQualityIssueKind =
  | 'not-monotonic'
  | 'duplicate-candle'
  | 'missing-candle-gap'
  | 'ohlc-invalid'
  | 'price-outlier'
  | 'stale-data'
  | 'synthetic-feed'
  | 'insufficient-history'
  | 'nonpositive-price'
  | 'source-unverified';

export interface DataQualityIssue {
  kind: DataQualityIssueKind;
  severity: 'info' | 'warn' | 'error';
  message: string;
  locations?: number[];
}

export type DataQualityStatus = 'OK' | 'DEGRADED' | 'UNUSABLE';

export interface DataQualityReport {
  status: DataQualityStatus;
  /** 0..100 — کاهش توسط هر issue بر اساس شدت */
  qualityScore: number;
  source: MarketDataSource | string;
  symbol: string;
  timeframe: string;
  candleCount: number;
  firstOpenTime: number;
  lastOpenTime: number;
  lastCloseTime: number;
  receivedAt: number;
  stalenessMs: number;
  issues: DataQualityIssue[];
  checks: {
    timestamps: boolean;
    ohlcSanity: boolean;
    gaps: boolean;
    duplicates: boolean;
    outliers: boolean;
    freshness: boolean;
    authenticity: boolean;
  };
}

export interface ValidateOptions {
  nowMs?: number;
  source: MarketDataSource | string;
  symbol: string;
  timeframe: string;
  /** حداکثر کندل‌های گم‌شدهٔ مجاز قبل از خطا */
  maxGapTolerated?: number;
  /** چند برابرِ tfMs کهنگی مجاز (پیش‌فرض 3) */
  stalenessMultiplier?: number;
  /** فقط برای محیط تست غیررسمی */
  allowSynthetic?: boolean;
  minCandles?: number;
  zOutlier?: number;
}

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

export function tfMsOf(timeframe: string): number {
  switch (timeframe) {
    case '1m': return 60_000;
    case '5m': return 300_000;
    case '15m': return 900_000;
    case '1h': return 3_600_000;
    default: {
      const m = /^(\d+)m$/.exec(timeframe);
      return m ? Number(m[1]) * 60_000 : 300_000;
    }
  }
}

/**
 * اعتبارسنجی کامل یک سری کندل — ورودِ رسمی به موتور فقط با status=OK مجاز است.
 */
export function validateCandles(candles: Candle[], opts: ValidateOptions): DataQualityReport {
  const nowMs = opts.nowMs ?? Date.now();
  const tfMs = tfMsOf(opts.timeframe);
  const maxGap = opts.maxGapTolerated ?? 2;
  const stalenessMult = opts.stalenessMultiplier ?? 3;
  const minCandles = opts.minCandles ?? 60;
  const zOutlier = opts.zOutlier ?? 6;
  const issues: DataQualityIssue[] = [];

  const checks = {
    timestamps: true,
    ohlcSanity: true,
    gaps: true,
    duplicates: true,
    outliers: true,
    freshness: true,
    authenticity: true,
  };

  if (opts.source === 'synthetic') {
    checks.authenticity = false;
    issues.push({
      kind: 'synthetic-feed',
      severity: opts.allowSynthetic ? 'info' : 'error',
      message: opts.allowSynthetic
        ? 'دادهٔ مصنوعی فقط برای محیط تست غیررسمی مجاز است'
        : 'دادهٔ مصنوعی برای پیش‌بینی رسمی ممنوع است',
    });
  }

  if (!Array.isArray(candles) || candles.length === 0) {
    return {
      status: 'UNUSABLE', qualityScore: 0, source: opts.source, symbol: opts.symbol,
      timeframe: opts.timeframe, candleCount: 0, firstOpenTime: 0, lastOpenTime: 0,
      lastCloseTime: 0, receivedAt: nowMs, stalenessMs: Number.POSITIVE_INFINITY,
      issues: [{ kind: 'insufficient-history', severity: 'error', message: 'هیچ کندلی موجود نیست' }],
      checks: { ...checks, timestamps: false, ohlcSanity: false, gaps: false, duplicates: false, outliers: false, freshness: false },
    };
  }

  if (candles.length < minCandles) {
    issues.push({
      kind: 'insufficient-history', severity: 'error',
      message: `تاریخچهٔ ناکافی: ${candles.length} کندل (حداقل ${minCandles} لازم است)`,
    });
  }

  // ۱) اعتبار OHLC و قیمت مثبت
  const badOhlc: number[] = [];
  for (let i = 0; i < candles.length; i++) {
    const c = candles[i];
    const finite = [c.time, c.open, c.high, c.low, c.close].every((v) => Number.isFinite(v));
    const sane =
      finite &&
      c.open > 0 && c.close > 0 && c.low > 0 &&
      c.high >= Math.max(c.open, c.close) &&
      c.low <= Math.min(c.open, c.close);
    if (!sane) badOhlc.push(i);
  }
  if (badOhlc.length > 0) {
    checks.ohlcSanity = false;
    issues.push({
      kind: 'ohlc-invalid', severity: 'error',
      message: `${badOhlc.length} کندل با ساختار OHLC نامعتبر`,
      locations: badOhlc.slice(0, 10),
    });
  }

  // ۲) ترتیب زمانی + تکراری + گپ
  const dupLoc: number[] = [];
  const gapLoc: number[] = [];
  let nonMonotonic = 0;
  for (let i = 1; i < candles.length; i++) {
    const dt = candles[i].time - candles[i - 1].time;
    if (dt < 0) { nonMonotonic += 1; continue; }
    if (dt === 0) dupLoc.push(i);
    else if (dt > tfMs) {
      const missing = Math.round(dt / tfMs) - 1;
      if (missing > maxGap) gapLoc.push(i);
    }
  }
  if (nonMonotonic > 0) {
    checks.timestamps = false;
    issues.push({ kind: 'not-monotonic', severity: 'error', message: `${nonMonotonic} جفت کندل با ترتیب زمانی معیوب` });
  }
  if (dupLoc.length > 0) {
    checks.duplicates = false;
    issues.push({ kind: 'duplicate-candle', severity: 'error', message: `${dupLoc.length} کندل تکراری (زمان بازشدن مضاعف)`, locations: dupLoc.slice(0, 10) });
  }
  if (gapLoc.length > 0) {
    checks.gaps = false;
    issues.push({ kind: 'missing-candle-gap', severity: 'warn', message: `${gapLoc.length} شکاف بزرگ در سری (${maxGap + 1}+ کندل گم‌شده)`, locations: gapLoc.slice(0, 10) });
  }

  // ۳) نمونهٔ پرت — Z بازدهی در برابر بازده‌های اخیر
  const closes = candles.map((c) => c.close);
  const rets: number[] = [];
  for (let i = 1; i < closes.length; i++) {
    if (closes[i - 1] > 0 && closes[i] > 0) rets.push(Math.log(closes[i] / closes[i - 1]));
  }
  if (rets.length >= 20) {
    const mean = rets.reduce((a, b) => a + b, 0) / rets.length;
    const sd = Math.sqrt(rets.reduce((a, b) => a + (b - mean) * (b - mean), 0) / (rets.length - 1));
    if (sd > 0) {
      const outlierLoc: number[] = [];
      rets.forEach((r, idx) => {
        if (Math.abs((r - mean) / sd) > zOutlier) outlierLoc.push(idx + 1);
      });
      if (outlierLoc.length > 0) {
        checks.outliers = false;
        issues.push({
          kind: 'price-outlier', severity: 'warn',
          message: `${outlierLoc.length} بازدهٔ پرت (|z| > ${zOutlier}) — احتمال خطای منبع`,
          locations: outlierLoc.slice(0, 10),
        });
      }
    }
  }

  // ۴) کهنگی داده
  const last = candles[candles.length - 1];
  const lastClose = last.time + tfMs;
  const stalenessMs = nowMs - lastClose;
  if (stalenessMs > tfMs * stalenessMult) {
    checks.freshness = false;
    issues.push({
      kind: 'stale-data', severity: 'error',
      message: `دادهٔ کهنه: آخرین بسته‌شدن ${Math.round(stalenessMs / 60000)} دقیقه قبل (${stalenessMult}× تایم‌فریم مجاز)`,
    });
  }

  // امتیاز: شروع ۱۰۰ − جریمه‌ها
  let score = 100;
  for (const it of issues) {
    if (it.severity === 'error') score -= 40;
    else if (it.severity === 'warn') score -= 10;
  }
  score = Math.round(clamp01(score / 100) * 100);

  let status: DataQualityStatus = 'OK';
  if (issues.some((i) => i.severity === 'error')) status = 'UNUSABLE';
  else if (issues.some((i) => i.severity === 'warn')) status = 'DEGRADED';

  return {
    status,
    qualityScore: score,
    source: opts.source,
    symbol: opts.symbol,
    timeframe: opts.timeframe,
    candleCount: candles.length,
    firstOpenTime: candles[0].time,
    lastOpenTime: last.time,
    lastCloseTime: lastClose,
    receivedAt: nowMs,
    stalenessMs: Number.isFinite(stalenessMs) ? stalenessMs : Number.MAX_SAFE_INTEGER,
    issues,
    checks,
  };
}

/** گیت رسمی: آیا این گزارش اجازهٔ صدور سیگنال رسمی می‌دهد؟
 *  UNUSABLE (خطای ساختاری/تقلبی) → ممنوع؛ DEGRADED (هشدار مثل گپ) → مجاز با ثبت یادداشت. */
export function isOfficialDataAllowed(report: DataQualityReport): boolean {
  return report.status !== 'UNUSABLE' && report.source !== 'synthetic';
}

/** توضیح فارسی وضعیت — برای UI و دلایل سیگنال */
export function dataQualityNoteFa(report: DataQualityReport): string {
  if (report.status === 'OK') return `کیفیت داده تأیید شد (${report.source} · ${report.candleCount} کندل · امتیاز ${report.qualityScore}/100)`;
  const first = report.issues[0];
  const base = first ? `${first.message}` : 'کیفیت داده پایین';
  return report.status === 'UNUSABLE'
    ? `داده غیرقابل‌اتکا — صدور سیگنال رسمی متوقف: ${base}`
    : `کیفیت داده پایین‌تر از حد مطلوب: ${base}`;
}
