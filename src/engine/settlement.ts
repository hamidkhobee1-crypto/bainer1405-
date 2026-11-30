import { FIVE_MINUTES_MS } from '../constants/assets';
import type { SignalPeriod } from '../types/trading';

export const periodMsOf = (tf: SignalPeriod = '5m'): number => tf === '15m' ? 15 * 60_000 : FIVE_MINUTES_MS;
import { Candle, MarketDataSource, SignalDirection, SignalStatus } from '../types/trading';

/**
 * موتور تسویهٔ دقیق — منطق خالص و تست‌پذیر برای رفع خطای اعداد «ورود / تسویه»
 * در بخش تاریخچه و داوری روند صعودی / نزولی.
 *
 * قواعد طلایی:
 *  1) تسویه فقط با کندلِ «دقیقاً همان کندل هدف» و فقط پس از بسته‌شدن واقعی آن انجام می‌شود.
 *  2) داوری صعودی/نزولی روی همان اعدادی انجام می‌شود که در جدول نمایش داده می‌شوند (رُند به decimals).
 *  3) مساوی بودن ورود و تسویه «TIE / برابر» است — نه بازندهٔ ساختگی.
 *  4) دادهٔ ساختگی (synthetic) هرگز عدد تسویه تولید نمی‌کند.
 *  5) اگر کندل دقیق در دسترس نباشد، سیگنال PENDING می‌ماند؛ تسویهٔ تقریبی فقط بعد از ۱۰ دقیقه
 *     و با برچسب «تسویه تقریبی» مجاز است.
 */

/** تلورانس مطابقت زمان باز شدن کندل هدف (±۳۰ ثانیه) */
export const SETTLE_TOLERANCE_MS = 30_000;

/** چند ثانیه بعد از بسته‌شدن کندل، close خوراک REST قابل‌اعتماد تلقی می‌شود */
export const REST_FINAL_DELAY_MS = 3_500;

/** بعد از این مدت (۱۰ دقیقه) اگر کندل دقیق نیامد، تسویهٔ تقریبی با برچسب مجاز می‌شود */
export const APPROX_SETTLE_DELAY_MS = 10 * 60_000;

export interface SettleVerdict {
  status: SignalStatus;
  entryPrice: number;
  closePrice: number;
}

/** آیا این کندل همان کندل هدف سیگنال است؟ */
export function isExactCandle(c: Candle, candleOpenTime: number): boolean {
  return Math.abs(c.time - candleOpenTime) < SETTLE_TOLERANCE_MS;
}

/**
 * دقیق‌ترین کندلِ بسته‌شدهٔ هدف را از میان کندل‌های خوراک پیدا می‌کند.
 * بسته‌شدن واقعی یعنی: کندل بعدی در خوراک موجود است، یا زمان بسته‌شدن + ۳.۵ ثانیه گذشته است.
 */
export function pickExactClosedCandle(
  candles: Candle[],
  candleOpenTime: number,
  candleCloseTime: number,
  nowMs: number,
  tf: SignalPeriod = '5m'
): Candle | undefined {
  if (!Array.isArray(candles) || candles.length === 0) return undefined;
  const periodMs = periodMsOf(tf);
  const sorted = [...candles].filter((c) => Number.isFinite(c.time) && Number.isFinite(c.open) && Number.isFinite(c.high) && Number.isFinite(c.low) && Number.isFinite(c.close) && Number.isFinite(c.volume) && c.open > 0 && c.close > 0 && c.high >= Math.max(c.open, c.close) && c.low <= Math.min(c.open, c.close)).sort((a, b) => a.time - b.time);
  const exact = sorted.find((c) => isExactCandle(c, candleOpenTime));
  if (!exact) return undefined;

  const hasNewerCandle = sorted.some(
    (c) => c.time >= candleOpenTime + periodMs - SETTLE_TOLERANCE_MS
  );
  if (hasNewerCandle || nowMs >= candleCloseTime + REST_FINAL_DELAY_MS) {
    return exact;
  }
  return undefined;
}

/**
 * آخرین راه (فقط پس از ۱۰ دقیقه): فقط اختلاف timestamp کوچک را می‌پذیرد؛
 * هرگز کندل بازهٔ مجاور را جایگزین نمی‌کند و کندل منتخب باید بسته شده باشد.
 */
export function pickApproximateCandle(
  candles: Candle[],
  candleOpenTime: number,
  tf: SignalPeriod = '5m',
  nowMs: number = Date.now()
): Candle | undefined {
  if (!Array.isArray(candles) || candles.length === 0) return undefined;
  const periodMs = periodMsOf(tf);
  let best: Candle | undefined;
  let bestDelta = Number.POSITIVE_INFINITY;
  for (const c of candles) {
    if (!Number.isFinite(c.time) || !Number.isFinite(c.close) || c.close <= 0) continue;
    if (nowMs < c.time + periodMs + REST_FINAL_DELAY_MS) continue;
    const delta = Math.abs(c.time - candleOpenTime);
    if (delta < bestDelta) {
      bestDelta = delta;
      best = c;
    }
  }
  // Approximation may bridge small timestamp drift only; never substitute an adjacent candle.
  if (best && bestDelta <= Math.min(SETTLE_TOLERANCE_MS * 2, periodMs / 2)) return best;
  return undefined;
}

/**
 * داوری روند صعودی/نزولی روی اعدادِ رُند‌شدهٔ نمایش‌دادنی.
 * تضمین می‌کند جدول هرگز با وضعیت تناقض نداشته باشد.
 */
export function judgeSignal(
  direction: SignalDirection,
  entryRaw: number,
  closeRaw: number,
  decimals: number
): SettleVerdict {
  const quantize = (value: number) => Number(value.toFixed(decimals));
  const entry = quantize(entryRaw);
  const close = quantize(closeRaw);

  if (entry === close) {
    return { status: 'TIE', entryPrice: entry, closePrice: close };
  }

  const isWin = direction === 'CALL' ? close > entry : close < entry;
  return {
    status: isWin ? 'WIN' : 'LOSS',
    entryPrice: entry,
    closePrice: close,
  };
}

/**
 * کیفیت تسویه بر اساس منبع داده (v4.0.0):
 *  - crypto: binance_vision / binance → دقیق · okx/bybit/cryptocompare → تقریبی
 *  - EURUSD: فقط منبع FX (fx_provider/yahoo_fx) دقیق است؛ تسویهٔ Binance در خط رسمی
 *    همین‌طور توسط isSettlementSourceAllowed مسدود می‌شود (برچسب تقریبی برای رکوردهای قدیمی).
 *  - synthetic هرگز نباید برسد (در فراخوان مسدود شده است)
 */
export function settleQualityForSource(
  assetId: string,
  source: MarketDataSource | undefined
): 'exact' | 'approximate' {
  if (source === undefined) return 'approximate';
  if (assetId === 'EURUSD') {
    return source === 'yahoo_fx' || source === 'fx_provider' ? 'exact' : 'approximate';
  }
  if (source === 'binance_vision' || source === 'binance' || source === 'fx_provider') return 'exact';
  return 'approximate';
}

/**
 * v4.0.0 — سیاست منبع تسویه (§8 مأموریت): دادهٔ Binance هرگز مرجع رسمی تسویهٔ EURUSD نیست.
 * EURUSD فقط با منبع FX واقعی (fx_provider/yahoo_fx) رسمی است؛ در نبود آن، تسویه متوقف
 * می‌ماند (PENDING) — نه تسویهٔ تقریبی با مبناي متفاوت.
 */
export type SettlementPolicy = 'fx_required' | 'crypto_exchange';

export const FX_SOURCES: ReadonlySet<string> = new Set(['fx_provider', 'yahoo_fx']);

export function settlementPolicyFor(assetId: string): SettlementPolicy {
  return assetId === 'EURUSD' ? 'fx_required' : 'crypto_exchange';
}

export function isSettlementSourceAllowed(assetId: string, source: MarketDataSource | string | undefined): boolean {
  if (source === 'synthetic') return false;
  if (settlementPolicyFor(assetId) === 'fx_required') {
    return source !== undefined && FX_SOURCES.has(String(source));
  }
  return source === 'binance_vision' || source === 'binance' || source === 'fx_provider' || source === 'yahoo_fx';
}

/** یادداشت وضعیت تسویه برای UI — صادقانه، بدون پنهان‌کاری */
export function settlementBlockNoteFa(assetId: string): string | null {
  if (settlementPolicyFor(assetId) === 'fx_required') {
    return 'تسویهٔ EURUSD نیازمند منبع FX معتبر است؛ در نبود آن سیگنال PENDING می‌ماند و تسویه با دادهٔ Binance ممنوع است (v4.0.0)';
  }
  return null;
}

/** رکورد ممیزی تغییر وضعیت تسویه — append-only (§15: نتیجهٔ تسویه‌شده بی‌صدا تغییر نمی‌کند) */
export interface SettlementAuditEntry {
  signalId: string;
  at: number;
  from: string;
  to: string;
  reason: string;
  actor: string;
}

export function settlementChangeAudit<T extends { id: string; status: SignalStatus }>(
  rec: T,
  to: SignalStatus,
  reason: string,
  actor: string
): SettlementAuditEntry | null {
  if (rec.status === to) return null;
  if (rec.status !== 'PENDING' && rec.status !== to) {
    // تغییر وضعیتِ رکورد تسویه‌شده فقط با ممیزی صریح مجاز است
    return { signalId: rec.id, at: Date.now(), from: rec.status, to, reason, actor };
  }
  return { signalId: rec.id, at: Date.now(), from: rec.status, to, reason, actor };
}

/**
 * v2.8.0 — ترمیم رکوردهای قدیمی (درخواست کاربر: «اگر عدد ورود و بسته شدن یکی باشد
 * نزند بازنده») — دو عیب واقعی در Turso/localStorage:
 *   A) رکوردهای تسویه‌شده با نسخهٔ قدیمی موتور که مساوی را LOSS ثبت کرده‌اند
 *      (شاهد زنده: DOGEUSDT entry=close=0.05881 → LOSS)
 *   B) رکوردهایی که روی float خام داوری شده‌اند اما جدول با decimals نمایش می‌دهد
 *      (شاهد زنده: AVAXUSDT 6.797/6.805 با dec=2 → نمایش هر دو «6.80» + بازنده)
 *
 * قانون: داوری مجدد با judgeSignal (روی اعداد رُند نمایش‌دادنی). اگر وضعیت ذخیره‌شده
 * با داوری نمایش‌سازگار متفاوت باشد، داوریِ جدید مقدم است — برای رکوردهای موتورِ فعلی
 * خروجی judgeSignal همان ذخیره‌شده است (بدون اثر)، فقط رکوردهای قدیمی ترمیم می‌شوند.
 */
export function reconcileSettledRecord<T extends {
  status: SignalStatus;
  direction: SignalDirection;
  entryPrice: number;
  closePrice?: number;
  decimals: number;
}>(rec: T): T {
  if (rec.status === 'PENDING' || rec.status === 'TIE') return rec;
  const { entryPrice, closePrice, decimals } = rec;
  if (!Number.isFinite(entryPrice) || !Number.isFinite(closePrice as number)) return rec;
  const verdict = judgeSignal(rec.direction, entryPrice, closePrice as number, decimals);
  if (verdict.status === rec.status) return rec;
  return {
    ...rec,
    status: verdict.status,
    entryPrice: verdict.entryPrice,
    closePrice: verdict.closePrice,
  };
}
