/**
 * دروازهٔ تصمیم‌گیری v2.0.0 — لایهٔ نهایی بین موتور ۹ لایه و صدور سیگنال.
 *
 * زنجیرهٔ گیت‌ها (ارزان به گران، قطعی):
 *   0) ترمز اضطراری (Circuit Breaker)
 *   1) فیلتر تقویم اقتصادی (±۱۵ دقیقه اخبار مهم — v2.8.0 سشن‌محور: فقط USD/ALL روی کریپتو، EUR هم برای EURUSD)
 *   2) همبستگی بیت‌کوین (حرکت شارپ > 0.5٪ → توقف آلت‌کوین)
 *   3) چاپینس ایندکس (> 61.8)
 *   4) نسبت سایه به بدنه (۳ کندل اخیر)
 *   5) دروازهٔ نوسان ATR (مرده / انفجاری)
 *   6) موتور ۹ لایه (شامل دروازه‌های داخلی خودش)
 *   7) عدم تعادل دفتر سفارشات + دیوار خرید/فروش (±۲٪)
 *   8) هم‌جهتی CVD
 *   9) دروازهٔ ستاپ شلوغ (امتیاز هم‌پوشانی ≥ ۷۰ → WAIT — کالیبراسیون معکوس v2.8.0)
 *   10) مدار دقت (v2.15.0): کالیبراسیون عدد اعلامی + جریمهٔ شکاف + ترمز بردِ زیر سکه‌انداز
 *
 *   v2.8.0 — کالیبراسیون داده‌محور با پروب ۲۱۵۰ سیگنال خام در دو پنجرهٔ تاریخی:
 *   MTF (EMA50/200 در 15m/1h) و ADX از زنجیرهٔ بلوک حذف شدند و به «یادداشت» تبدیل شدند،
 *   چون سیگنال‌های بلوک‌شدهٔ آن‌ها برد بالاتری داشتند (MTF: 52.3%/56.6% بلوکی در برابر
 *   46.5%/48.9% پاس؛ ADX: تفاوت بی‌معنا). این گیت‌ها سرمایه را محافظت نمی‌کردند،
 *   بلکه بهترین فرصت‌ها را حذف می‌کردند. جزئیات: scripts/probe_gate_calibration.ts
 *   (مفاد کامل در worklog v2.8.0)
 *
 * خروجی همیشه «تصمیم» است: CALL / PUT / WAIT با دلایل کامل، بازهٔ ورود مجاز
 * و (در صورت اجرای بک‌تست) نرخ برد واقعی استراتژی روی کندل‌های اخیر.
 *
 * همهٔ داده‌های بیرونی (دپت، CVD، خبر، HTF، بیت‌کوین) به‌صورت context تزریق
 * می‌شوند تا این ماژول خالص و تست‌پذیر بماند. نبودِ داده = fail-open با یادداشت.
 */

import { runQuantEngine } from './quantEngine';
import { applyAccuracyCircuit, type AccuracyContext } from './accuracy';
import {
  ADX_DEAD_THRESHOLD,
  atrGateVerdict,
  averageDirectionalIndex,
  btcRecentMovePct,
  btcShockBlocksAltcoin,
  dynamicWeightAdjustment,
  entryZone,
  isChoppyMarket,
  mtfVerdict,
  newsImpactFor,
  timerDirectionVote,
  CROWDED_SETUP_SCORE,
  wickToBodyExcessive,
  type BreakerState,
  type LayerStatsMap,
  type NewsEvent,
  type NewsImpact,
  type TimerDirectionVote,
} from './filters';
import { judgeSignal } from './settlement';
import {
  type AssetConfig,
  type Candle,
  type MarketDataSource,
  type QuantPrediction,
  type SignalDirection,
  type SignalRecord,
} from '../types/trading';

export interface DepthSnapshot {
  available: boolean;
  source?: string;
  imbalance?: number; // bid/(bid+ask) در محدودهٔ ±۲٪
  sellWall?: boolean;
  buyWall?: boolean;
}

export interface CvdSnapshot {
  available: boolean;
  deltaPct?: number; // درصد دلتای خریدار مارکت نسبت به کل حجم
  direction?: 'buy' | 'sell' | 'flat';
}

export interface DecisionContext {
  candles5m: Candle[];
  source?: MarketDataSource;
  /** v2.5.0 — پریود اصلی تصمیم: «5m» پیش‌فرض؛ «15m» یعنی موتور روی کندل ۱۵ دقیقه‌ای تصمیم می‌گیرد */
  primaryTf?: '5m' | '15m';
  candles1m?: Candle[];
  candles15m?: Candle[];
  candles1h?: Candle[];
  btcCandles?: Candle[];
  depth?: DepthSnapshot;
  cvd?: CvdSnapshot;
  news?: NewsEvent[];
  layerStats?: LayerStatsMap;
  breakerOverride?: BreakerState;
  /** v2.15.0 — مدار دقت: Walk-Forward همان دارایی + بردِ زندهٔ اخیر (null = بدون مداخله) */
  accuracy?: AccuracyContext | null;
  nowMs?: number;
}

export interface DecisionOutcome extends QuantPrediction {
  finalDirection: SignalDirection;
  gateBlocks: string[];
  gateNotes: string[];
  entryZone: { low: number; high: number };
  overlapScore: number; // امتیاز هم‌پوشانی شرایط موتور (مبنای عدم معامله)
  /** v2.5.0 — پریود فعالی که این تصمیم روی آن صادر شد */
  tf: '5m' | '15m';
  dynamicBonus: number;
  realWinRate?: number;
  backtestSamples?: number;
  confidenceSource: 'engine' | 'backtest';
  breaker?: BreakerState;
  newsEvent?: string;
  timerVote: TimerDirectionVote;
  newsImpact?: NewsImpact;
}

function pushBlock(blocks: string[], note: string) {
  blocks.push(note);
}

/**
 * هستهٔ تصمیم — از کندل‌ها + کانتکست، یک DecisionOutcome می‌سازد.
 */
export function runDecision(
  asset: AssetConfig,
  ctx: DecisionContext,
  isOfficialTrigger: boolean
): DecisionOutcome {
  const nowMs = ctx.nowMs ?? Date.now();
  // v2.5.0 — سری اصلی تصمیم: در پریود ۱۵m، موتور روی کندل ۱۵ دقیقه‌ای تصمیم می‌گیرد
  // (نیازمند ≥۲۰۰ کندل برای EMA200)؛ گیت‌های کندل‌محور هم روی همان سری ارزیابی می‌شوند.
  const primary =
    ctx.primaryTf === '15m' && ctx.candles15m && ctx.candles15m.length >= 200
      ? ctx.candles15m
      : ctx.candles5m;
  const primaryTf: '5m' | '15m' =
    ctx.primaryTf === '15m' && primary === ctx.candles15m ? '15m' : '5m';
  const base = runQuantEngine(asset, primary, ctx.source ?? 'binance', isOfficialTrigger);
  const blocks: string[] = [];
  const notes: string[] = [];

  // 0) Circuit Breaker
  let breaker: BreakerState | undefined;
  if (ctx.breakerOverride) {
    breaker = ctx.breakerOverride;
    if (breaker.active && breaker.untilMs) {
      pushBlock(
        blocks,
        `ترمز اضطراری: ${breaker.losses} باخت متوالی روی این دارایی — توقف صدور تا ${new Date(
          breaker.untilMs
        ).toLocaleTimeString('fa-IR', { hour: '2-digit', minute: '2-digit' })}`
      );
    }
  }

  // 1) تقویم اقتصادی — بلوک ±۱۵ دقیقه + تأثیر گرِیف نزدیکی خبر روی اطمینان
  //    v2.8.0 — سشن‌محور: ارزهای منطقه‌ای روی دارایی‌های این سبد اثر ندارند
  const newsImpact = newsImpactFor(ctx.news, nowMs, asset.id);
  if (newsImpact.level === 'blocked' && newsImpact.event) {
    pushBlock(blocks, newsImpact.note);
  } else if (newsImpact.level !== 'none') {
    notes.push(newsImpact.note);
  }

  if (primaryTf === '15m') {
    notes.push('پریود سیگنال: ۱۵ دقیقه — موتور روی کندل ۱۵m تصمیم گرفت و گیت‌های کندل‌محور با آستانهٔ ۱۵m مقیاس شدند');
  }

  const candidateDir =
    base.direction === 'WAIT'
      ? base.callScore >= base.putScore
        ? 'CALL'
        : 'PUT'
      : base.direction;

  // 1.ب) رأی جهت تایم‌فریم‌ها — جهت تایمرها در تصمیم نهایی لحاظ می‌شود (v2.2.0)
  const timerVote = timerDirectionVote(
    {
      '1m': ctx.candles1m,
      '5m': ctx.candles5m,
      '15m': ctx.candles15m,
      '1h': ctx.candles1h,
    },
    candidateDir
  );
  notes.push(timerVote.note);

  // 2) همبستگی بیت‌کوین
  const btcMove = btcRecentMovePct(ctx.btcCandles);
  if (btcShockBlocksAltcoin(btcMove, asset.id)) {
    pushBlock(
      blocks,
      `حرکت شارپ بیت‌کوین (${btcMove!.toFixed(2)}٪ در ۵ دقیقه) — صدور سیگنال آلت‌کوین موقتاً متوقف شد`
    );
  }

  // 3) مولتی‌تایم‌فریم — v2.8.0: از «بلوک» به «یادداشت» (کالیبراسیون دو پنجره‌ای:
  //    برد سیگنال‌های خلاف MTF بالاتر بود — این گیت بهترین فرصت‌ها را حذف می‌کرد)
  const mtf = mtfVerdict(ctx.candles15m, ctx.candles1h, candidateDir);
  if (!mtf.pass) {
    notes.push(`MTF خلاف جهت کاندید (یادداشت کالیبراسیون v2.8.0 — دیگر بلوک نیست): ${mtf.note}`);
  } else {
    notes.push(mtf.note);
  }

  // 4) چاپینس — v2.5.0: روی سری اصلی (۵m یا ۱۵m)
  if (isChoppyMarket(primary)) {
    pushBlock(blocks, 'شاخص Choppiness بالای 61.8 — بازار رنج و در حال شکار استاپ (لغو همهٔ سیگنال‌ها)');
  }

  // 5) ADX — v2.8.0: از «بلوک» به «یادداشت» (کالیبراسیون: تفاوت برد بی‌معنا بود)
  const adx = averageDirectionalIndex(primary);
  if (adx !== null && adx < ADX_DEAD_THRESHOLD) {
    notes.push(`ADX خنثی (${adx.toFixed(1)} < ${ADX_DEAD_THRESHOLD}) — یادداشت کالیبراسیون v2.8.0: دیگر بلوک نیست`);
  }

  // 6) سایه به بدنه
  if (wickToBodyExcessive(primary)) {
    pushBlock(blocks, 'نسبت سایه به بدنه در ۳ کندل اخیر بیش از ۲ برابر — بی‌ثباتی شدید قیمت');
  }

  // 7) ATR gate — آستانه‌ها با پریود مقیاس می‌شوند (√۳ برای ۱۵m)
  const atrV = atrGateVerdict(primary, primaryTf);
  if (atrV === 'dead') {
    pushBlock(blocks, 'دروازهٔ ATR: بازار مرده (کندل‌های بسیار کوچک) — اسپرد و ریسک نامتوازن');
  } else if (atrV === 'explosive') {
    pushBlock(
      blocks,
      primaryTf === '15m'
        ? 'دروازهٔ ATR: نوسان انفجاری — خارج از ظرفیت پیش‌بینی ۱۵ دقیقه‌ای'
        : 'دروازهٔ ATR: نوسان انفجاری — خارج از ظرفیت پیش‌بینی ۵ دقیقه‌ای'
    );
  }

  // وزن پویا + رأی تایم‌فریم‌ها − جریمهٔ خبر، روی امتیاز اطمینان موتور
  const dyn = dynamicWeightAdjustment(base.layers, ctx.layerStats ?? {}, candidateDir);
  notes.push(...dyn.notes);
  const preAccConfidence = Math.max(
    50,
    Math.min(
      92,
      base.confidence + dyn.bonus + timerVote.bonus - newsImpact.penalty
    )
  );

  // v2.15.0 — مدار دقت: عدد اعلامی به بردِ واقعی (Walk-Forward + زنده) گره می‌خورد؛
  // شکاف بزرگ → عدد کالیبره + جریمهٔ آستانه؛ بردِ اثبات‌شدهٔ زیر سکه‌انداز → ترمز سخت
  const acc = applyAccuracyCircuit(
    preAccConfidence,
    ctx.accuracy ?? null,
    base.thresholdInfo?.effectiveThreshold ?? 70
  );
  const adjustedConfidence = acc.calibratedConfidence;
  if (acc.blockReason) {
    pushBlock(blocks, acc.blockReason);
  }
  notes.push(...acc.notes);

  // 8) عدم تعادل دفتر سفارشات
  if (ctx.depth?.available && base.direction !== 'WAIT') {
    const d = ctx.depth;
    if (d.sellWall && candidateDir === 'CALL') {
      pushBlock(blocks, 'دیوار فروش سنگین در دفتر سفارشات (عمق ±۲٪) — سیگنال خرید مسدود شد');
    }
    if (d.buyWall && candidateDir === 'PUT') {
      pushBlock(blocks, 'دیوار خرید سنگین در دفتر سفارشات (عمق ±۲٪) — سیگنال فروش مسدود شد');
    }
    if (typeof d.imbalance === 'number') {
      if (candidateDir === 'CALL' && d.imbalance < 0.35) {
        pushBlock(blocks, `عدم تعادل شدید به سمت فروش (تعادل خرید ${(d.imbalance * 100).toFixed(0)}٪)`);
      }
      if (candidateDir === 'PUT' && d.imbalance > 0.65) {
        pushBlock(blocks, `عدم تعادل شدید به سمت خرید (تعادل خرید ${(d.imbalance * 100).toFixed(0)}٪)`);
      }
    }
    notes.push(`دفتر سفارشات (${d.source}): تعادل خرید ${((d.imbalance ?? 0.5) * 100).toFixed(0)}٪`);
  } else if (ctx.depth && !ctx.depth.available) {
    notes.push('دادهٔ دفتر سفارشات در دسترس نیست — این گیت نادیده گرفته شد');
  }

  // 9) CVD
  if (ctx.cvd?.available && base.direction !== 'WAIT') {
    const c = ctx.cvd;
    const dir: 'buy' | 'sell' | 'flat' = c.direction ?? 'flat';
    const aligned =
      (candidateDir === 'CALL' && dir === 'buy') || (candidateDir === 'PUT' && dir === 'sell');
    if (!aligned && dir !== 'flat') {
      pushBlock(
        blocks,
        `CVD هم‌جهت نیست (${dir === 'buy' ? 'فشار خریدار مارکت' : 'فشار فروشندهٔ مارکت'} ${(
          Math.abs(c.deltaPct ?? 0)
        ).toFixed(1)}٪) — تایید جریان سفارشات گرفته نشد`
      );
    } else if (aligned) {
      notes.push(`تایید CVD: جریان سفارشات هم‌سو با سیگنال (${(c.deltaPct ?? 0).toFixed(1)}٪)`);
    }
  } else if (ctx.cvd && !ctx.cvd.available) {
    notes.push('دادهٔ CVD در دسترس نیست — این گیت نادیده گرفته شد');
  }

  // 9) دروازهٔ ستاپ شلوغ — v2.8.0 کالیبراسیون معکوس (قبلاً: «≥۸۰ لازم» که با داده رد شد:
  //    سبدِ گذرانندهٔ آن فقط ۳.۵٪ سیگنال‌ها با برد 39-42% بود؛ این گیت عامل اصلی
  //    «همیشه WAIT» بود). قانون جدید: ≥۷۰ یعنی همهٔ لایه‌ها یک‌جهت — ورود دیرهنگام.
  const overlapScore = Math.max(base.callScore, base.putScore);
  const overlapPass = overlapScore < CROWDED_SETUP_SCORE;
  const finalDirection: SignalDirection =
    blocks.length > 0 || base.direction === 'WAIT' || !overlapPass
      ? 'WAIT'
      : base.direction;

  if (!overlapPass && base.direction !== 'WAIT' && blocks.length === 0) {
    pushBlock(
      blocks,
      `ستاپ شلوغ: امتیاز هم‌پوشانی ${overlapScore} ≥ ${CROWDED_SETUP_SCORE} — حرکت خرج شده و ورود دیرهنگام (کالیبراسیون v2.8.0)`
    );
  }

  const zone = entryZone(base.entryPrice);
  const confidenceForDisplay = Math.round(adjustedConfidence);

  const gateSummary = buildGateSummary(finalDirection, blocks, overlapScore, dyn.bonus);

  return {
    ...base,
    confidence: confidenceForDisplay,
    direction: finalDirection,
    finalDirection,
    tf: primaryTf,
    gateBlocks: blocks,
    gateNotes: notes.slice(0, 6),
    entryZone: zone,
    overlapScore,
    dynamicBonus: dyn.bonus,
    confidenceSource: 'engine',
    breaker,
    newsEvent: newsImpact.event?.title,
    timerVote,
    newsImpact: newsImpact.level === 'none' ? undefined : newsImpact,
    reasons: buildReasons(base.reasons, gateSummary, notes),
    evaluatedAt: nowMs,
  };
}

function buildGateSummary(
  direction: SignalDirection,
  blocks: string[],
  overlapScore: number,
  dynBonus: number
): string {
  if (direction !== 'WAIT') {
    const dynPart = dynBonus !== 0 ? ` · وزن پویا ${dynBonus >= 0 ? '+' : ''}${dynBonus}` : '';
    return `سیگنال تأیید نهایی ${direction} (هم‌پوشانی ${overlapScore}/100${dynPart})`;
  }
  if (blocks.length > 0) return blocks[0];
  return 'در انتظار شرایط مناسب — هیچ هم‌گرایی قابل معامله‌ای فعال نیست';
}

function buildReasons(baseReasons: string[], gateSummary: string, notes: string[]): string[] {
  return [gateSummary, ...baseReasons, ...notes].slice(0, 8);
}

// ---------------------------------------------------------------------------
// بک‌تست — نرخ برد واقعی استراتژی روی کندل‌های بسته‌شدهٔ اخیر + آمار لایه‌ها
// ---------------------------------------------------------------------------

export interface BacktestResult {
  winRate: number | null;
  samples: number;
  wins: number;
  losses: number;
  ties: number;
  layerStats: LayerStatsMap;
  evaluatedCandles: number;
}

/**
 * روی N کندل بسته‌شدهٔ اخیر، همان زنجیرهٔ تصمیم (فقط گیت‌های متعلق به کندل:
 * چاپینس، ADX، سایه/بدنه، ATR، عدم معامله + موتور) اجرا می‌شود و با کندل بعدی تسویه می‌شود.
 * گیت‌های کانتکستی (دپت/CVD/خبر/MTF/بیت‌کوین/ترمز) در بک‌تست لحاظ نمی‌شوند —
 * چون تاریخچهٔ آن‌ها در دسترس نیست؛ نرخ برد نتیجه کمی خوش‌بینانه است و برچسب می‌خورد.
 */
export function backtestStrategy(
  asset: AssetConfig,
  candles: Candle[],
  opts: { candles?: number; source?: MarketDataSource; tf?: '5m' | '15m' } = {}
): BacktestResult {
  const N = opts.candles ?? 100;
  const stats: LayerStatsMap = {};
  let wins = 0, losses = 0, ties = 0, evaluated = 0;

  const start = Math.max(220, candles.length - N - 1);
  for (let i = start; i < candles.length - 1; i++) {
    const slice = candles.slice(0, i + 1);
    if (slice.length < 220) continue; // موتور به دادهٔ کافی نیاز دارد
    const base = runQuantEngine(asset, slice, 'binance', false);
    const candidateDir =
      base.direction === 'WAIT' ? (base.callScore >= base.putScore ? 'CALL' : 'PUT') : base.direction;

    // گیت‌های متعلق به کندل
    if (base.direction === 'WAIT') { evaluated++; continue; }
    if (isChoppyMarket(slice)) { evaluated++; continue; }
    const adx = averageDirectionalIndex(slice);
    if (adx !== null && adx < ADX_DEAD_THRESHOLD) { evaluated++; continue; }
    if (wickToBodyExcessive(slice)) { evaluated++; continue; }
    if (atrGateVerdict(slice, opts.tf ?? '5m') !== 'ok') { evaluated++; continue; }
    const overlapScore = Math.max(base.callScore, base.putScore);
    if (overlapScore >= CROWDED_SETUP_SCORE) { evaluated++; continue; }

    const next = candles[i + 1];
    const verdict = judgeSignal(candidateDir, candles[i].close, next.close, asset.decimals);
    evaluated++;
    if (verdict.status === 'WIN') wins++;
    else if (verdict.status === 'LOSS') losses++;
    else ties++;

    // آمار لایه‌ها: هر لایه که با جهت نهایی رأی داده — برد/باخت رأی ثبت می‌شود
    for (const l of base.layers) {
      const vote = candidateDir === 'CALL' ? l.pointsCall - l.pointsPut : l.pointsPut - l.pointsCall;
      if (vote <= 0) continue;
      const st = stats[l.id] ?? { wins: 0, losses: 0 };
      if (verdict.status === 'WIN') st.wins++;
      else if (verdict.status === 'LOSS') st.losses++;
      stats[l.id] = st;
    }
  }

  const settled = wins + losses;
  return {
    winRate: settled >= 10 ? (wins / settled) * 100 : null,
    samples: settled,
    wins,
    losses,
    ties,
    layerStats: stats,
    evaluatedCandles: evaluated,
  };
}

/** بریدن آمار لایه‌ها به پنجرهٔ ۵۰ نمونهٔ اخیر (برای ذخیره‌سازی و وزن‌دهی پویا) */
export function trimLayerStats(stats: LayerStatsMap): LayerStatsMap {
  const out: LayerStatsMap = {};
  for (const [id, st] of Object.entries(stats)) {
    const total = st.wins + st.losses;
    if (total <= 50) { out[id] = st; continue; }
    const keep = 50;
    const ratio = st.wins / total;
    const wins = Math.round(ratio * keep);
    out[id] = { wins, losses: keep - wins };
  }
  return out;
}
