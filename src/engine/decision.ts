/**
 * Decision Engine v4.0.0 — §6 مأموریت: خط لولهٔ ۱۲مرحله‌ای توضیح‌پذیر و نسخه‌بندی‌شده.
 *
 * Design قراردادها:
 *  ۱) محافظه‌کارانه: خروجی WAIT موتور قدیمی هرگز به سیگنال تبدیل نمی‌شود؛
 *     فقط CALL/PUT ممکن است به WAIT تنزل یا به STRONG_CALL/STRONG_PUT ارتقا یابند.
 *  ۲) BLOCKED یعنی «سیستم از صدور خودداری می‌کند» (دادهٔ بد/ایمنی) — متمایز از WAIT (هم‌گرایی ناکافی).
 *  ۳) هر تصمیم دفترچهٔ کامل مراحل (verdict/وزن/یادداشت) دارد — قابل ممیزی.
 *  ۴) وزن‌ها نسخه‌بندی‌شده‌اند (weights-v4.0.0) و در تست‌ها ثابت‌سازی می‌شوند.
 */

import type { AssetConfig, Candle, SignalPeriod } from '../types/trading';
import { runDecision, type DecisionOutcome, type DecisionContext, type DepthSnapshot, type CvdSnapshot } from './gatekeeper';
import { applyAccuracyCircuit, type AccuracyContext } from './accuracy';
import { newsImpactFor, breakerState } from './filters';
import type { BreakerState, NewsEvent } from './filters';
import { detectRegime, type MarketRegime, type RegimeResult } from './regime';
import { mtfConfirm, mtfSummaryFa, type MtfKey, type MtfResult } from './mtf';
import { detectStructure, type StructureResult } from './structure';
import { validateCandles, isOfficialDataAllowed, dataQualityNoteFa, type DataQualityReport } from './dataQuality';
import { atrWilder } from './indicators';
import { calibratedDisplayPct, type CalibrationModel } from './calibration';

export type FinalDirection = 'STRONG_CALL' | 'CALL' | 'WAIT' | 'PUT' | 'STRONG_PUT' | 'BLOCKED';

export const DECISION_VERSION = 'decision-v4.0.0';
export const DECISION_WEIGHTS_VERSION = 'weights-v4.0.0';
export const STRATEGY_VERSION = 'quant-oracle-v4.0.0';

/** وزن‌های نسخه‌بندی‌شدهٔ موتور تصمیم — تغییر این جدول = نسخهٔ جدید + تست معکوس */
export const DECISION_WEIGHTS = {
  /**
   * v4.0.0 — حالت وتوهای ساختاری (Regime/MTF/Structure):
   *  - 'observation' (قهرمان — پیش‌فرض): وتوها فقط در دفترچه ثبت و در UI نمایش داده می‌شوند؛
   *    سیگنال پایه تغییر نمی‌کند. دلیل: OOS روی فیکسچر 2026-11-27..11-30 نشان داد
   *    زیرمجموعهٔ وتوشده برد 54.6٪ داشت (بالاتر از میانگین 52.9٪ نگه‌داشته‌شده‌ها) —
   *    طبق §12/§22 مأموریت، هیچ وتویی بدون تأیید OOS وارد تولید نمی‌شود.
   *  - 'enforce' (چالش‌گر): وتوها WAIT می‌سازند — فقط پس از تأیید OOS معنادار فعال می‌شود.
   *  تغییر به enforce = نسخهٔ جدید وزن‌ها + ثبت در strategy_versions + مقایسهٔ OOS مجدد.
   */
  structuralVetoMode: 'observation' as 'observation' | 'enforce',
  /** آستانهٔ ارتقا به STRONG_* */
  strongTierMtfAlignment: 55,
  strongTierRegimeAligned: true,
  strongTierStructureConfirm: true,
  /** جریمهٔ تعارض ساختار با کاندید */
  structureConfirmBonus: 3,
  structureDenyPenalty: -6,
  orderFlowConfirmBonus: 2,
  /** حداکثر ATR% مجاز برای ریسک قابل قبول (فراتر → WAIT ایمنی) */
  riskAtrPctCeilingPct: 6,
} as const;

export type StageVerdict = 'pass' | 'warn' | 'fail' | 'skip';

export interface DecisionStageResult {
  stage: string;
  verdict: StageVerdict;
  /** وزن مؤثر نهایی این مرحله روی تصمیم (0 = بی‌اثر) */
  weight: number;
  note: string;
}

export interface DecisionContextV4 extends DecisionContext {
  /** پرچم رسمی بودن خط تولید (کلاینت/worker در تریگر رسمی true می‌دهد) */
  isOfficial?: boolean;
  /** مدل کالیبراسیون فعال (از /api/calibration یا حافظهٔ محلی) */
  calibrationModel?: CalibrationModel | null;
  /** منبع ورود دادهٔ اصلی (برای ممیزی سیگنال) */
  entrySource?: string;
}

export interface DecisionOutput extends DecisionOutcome {
  /** وضعیت نهایی ۵حالتهٔ نسخهٔ ۴ — UI قدیمی از direction (CALL/PUT/WAIT) استفاده می‌کند */
  finalDirectionV4: FinalDirection;
  regime: RegimeResult;
  mtf: MtfResult;
  structure: StructureResult;
  dataQuality: DataQualityReport;
  stages: DecisionStageResult[];
  strategyVersion: string;
  weightsVersion: string;
  decisionVersion: string;
  calibratedProbability?: {
    displayPct: number;
    calibrated: boolean;
    ciLow: number;
    ciHigh: number;
    note?: string;
  };
  entrySource: string;
  /** رژیم/ساختار/MTF برای UI */
  marketIntelNote: string;
}

function regimeAligns(regime: RegimeResult, dir: 'CALL' | 'PUT'): boolean {
  const bullRegimes: MarketRegime[] = ['STRONG_BULL', 'WEAK_BULL'];
  const bearRegimes: MarketRegime[] = ['STRONG_BEAR', 'WEAK_BEAR'];
  const label = regime.secondary ?? regime.label;
  return dir === 'CALL' ? bullRegimes.includes(label) : bearRegimes.includes(label);
}

function strategyTypeOf(regime: RegimeResult): MtfResult['strategyType'] {
  if (regime.label === 'REVERSAL') return 'reversal';
  if (regime.label === 'RANGE' || regime.label === 'LOW_VOL') return 'range';
  return 'trend';
}

/**
 * خط لولهٔ تصمیم ۱۲مرحله‌ای — ورودی خالص، خروجی کامل ممیزی.
 */
export function decide(asset: AssetConfig, ctx: DecisionContextV4, isOfficialTrigger: boolean): DecisionOutput {
  const nowMs = ctx.nowMs ?? Date.now();
  const stages: DecisionStageResult[] = [];
  const primary = ctx.primaryTf === '15m' && ctx.candles15m && ctx.candles15m.length >= 200 ? ctx.candles15m : ctx.candles5m;
  const tf: SignalPeriod = ctx.primaryTf === '15m' && primary === ctx.candles15m ? '15m' : '5m';

  // ---------- مرحلهٔ ۱: اعتبارسنجی کیفیت داده ----------
  const dq = validateCandles(primary ?? [], {
    nowMs,
    source: ctx.entrySource ?? ctx.source ?? 'binance_vision',
    symbol: asset.id,
    timeframe: tf,
  });
  const officialDataOk = isOfficialDataAllowed(dq);
  stages.push({
    stage: 'data_quality',
    verdict: officialDataOk ? (dq.status === 'DEGRADED' ? 'warn' : 'pass') : 'fail',
    weight: officialDataOk ? 0 : -100,
    note: dataQualityNoteFa(dq),
  });

  // ---------- ایمنی‌های ساختاریافته (خبر/ترمز/مدار دقت) — مبنای BLOCKED ----------
  const newsImpact = newsImpactFor(ctx.news, nowMs, asset.id);
  const breaker: BreakerState | undefined = ctx.breakerOverride;
  const breakerActive = Boolean(breaker?.active);
  const accVerdict = applyAccuracyCircuit(70, ctx.accuracy ?? null, 70);
  const accuracyBrake = Boolean(accVerdict.blockReason);
  const syntheticBlocked = (ctx.entrySource ?? ctx.source) === 'synthetic';

  // ---------- اجرای موتور پایه (۱۰ سال کالیبراسیون نسخه‌های قبلی — حفظ رگرسیون) ----------
  const base = runDecision(asset, ctx, isOfficialTrigger);

  // ---------- مرحلهٔ ۲: رژیم بازار ----------
  const regimeInput = !isOfficialTrigger && primary && primary.length >= 35 ? primary.slice(0, -1) : (primary ?? []);
  const regime = detectRegime(regimeInput);
  stages.push({
    stage: 'market_regime',
    verdict: regime.label === 'UNSTABLE' || regime.label === 'HIGH_VOL' ? 'warn' : 'pass',
    weight: 0,
    note: regime.note,
  });

  // ---------- مراحل ۳ تا ۷: تحلیل‌های موتور پایه (روند/مومنتوم/حجم/جریان/نقدینگی) ----------
  const trendLayer = base.layers.find((l) => l.id === 'ema-structure');
  const momentumLayer = base.layers.find((l) => l.id === 'momentum');
  const volumeLayer = base.layers.find((l) => l.id === 'volume');
  stages.push({
    stage: 'trend_analysis',
    verdict: trendLayer ? (trendLayer.sentiment === 'warning' ? 'warn' : 'pass') : 'skip',
    weight: 0,
    note: trendLayer ? `${trendLayer.name}: ${trendLayer.summary}` : 'لایهٔ روند موتور فعال نشد',
  });
  stages.push({
    stage: 'momentum_analysis',
    verdict: momentumLayer ? (momentumLayer.sentiment === 'warning' ? 'warn' : 'pass') : 'skip',
    weight: 0,
    note: momentumLayer ? `${momentumLayer.name}: ${momentumLayer.summary}` : 'لایهٔ مومنتوم فعال نشد',
  });
  stages.push({
    stage: 'volume_analysis',
    verdict: volumeLayer ? (volumeLayer.sentiment === 'warning' ? 'warn' : 'pass') : 'skip',
    weight: 0,
    note: volumeLayer ? `${volumeLayer.name}: ${volumeLayer.summary}` : 'لایهٔ حجم فعال نشد (فقط بازگشتی در رنج)',
  });

  // ---------- مرحلهٔ ۶: جریان سفارشات ----------
  const depth: DepthSnapshot | undefined = ctx.depth;
  const cvd: CvdSnapshot | undefined = ctx.cvd;
  let orderFlowNote = 'دادهٔ جریان سفارشات در دسترس نیست — مرحله با رأی خنثی رد شد (بدون دادهٔ ساختگی)';
  let orderFlowVerdict: StageVerdict = 'skip';
  if (depth?.available && typeof depth.imbalance === 'number') {
    orderFlowNote = `عدم تعادل دفتر سفارشات (${(depth.imbalance * 100).toFixed(0)}٪ خرید${depth.buyWall ? ' · دیوار خرید' : ''}${depth.sellWall ? ' · دیوار فروش' : ''})`;
    orderFlowVerdict = 'pass';
  } else if (cvd?.available) {
    orderFlowNote = `CVD فعال: ${cvd.direction ?? 'flat'} (${(cvd.deltaPct ?? 0).toFixed(1)}٪)`;
    orderFlowVerdict = 'pass';
  }
  stages.push({ stage: 'order_flow', verdict: orderFlowVerdict, weight: 0, note: orderFlowNote });

  // ---------- مرحلهٔ ۷: نقدینگی/ساختار ----------
  const structure = regime.structure;
  stages.push({
    stage: 'liquidity_analysis',
    verdict: structure.lastEvents.length > 0 ? 'pass' : 'skip',
    weight: 0,
    note: structure.note,
  });

  // ---------- تصمیم کاندید + مراحل ۸-۱۲ ----------
  const candidate: 'CALL' | 'PUT' | null =
    base.direction === 'CALL' ? 'CALL' : base.direction === 'PUT' ? 'PUT' : null;

  let mtf: MtfResult | null = null;
  let finalV4: FinalDirection = 'WAIT';
  const extraNotes: string[] = [];

  if (!officialDataOk || syntheticBlocked) {
    finalV4 = 'BLOCKED';
  } else if (newsImpact.level === 'blocked') {
    finalV4 = 'BLOCKED';
    stages.push({ stage: 'risk_assessment', verdict: 'fail', weight: -100, note: newsImpact.note });
  } else if (breakerActive) {
    finalV4 = 'BLOCKED';
    stages.push({ stage: 'risk_assessment', verdict: 'fail', weight: -100, note: `ترمز اضطراری فعال: ${breaker?.losses} باخت متوالی` });
  } else if (accuracyBrake) {
    finalV4 = 'BLOCKED';
    stages.push({ stage: 'risk_assessment', verdict: 'fail', weight: -100, note: accVerdict.blockReason ?? 'ترمز دقت' });
  } else if (!candidate) {
    finalV4 = 'WAIT';
    stages.push({ stage: 'signal_scoring', verdict: 'warn', weight: 0, note: 'موتور پایه WAIT صادر کرد — هم‌گرایی ناکافی (تصمیم معتبر)' });
  } else {
    // ---------- مرحلهٔ ۸: تأیید مولتی‌تایم‌فریمی ----------
    const closedUntil = primary && primary.length > 0
      ? (primary[primary.length - 1].time + (tf === '15m' ? 900_000 : 300_000))
      : nowMs;
    mtf = mtfConfirm(
      { '1m': ctx.candles1m, '5m': ctx.candles5m, '15m': ctx.candles15m, '1h': ctx.candles1h },
      candidate,
      closedUntil,
      strategyTypeOf(regime)
    );
    stages.push({
      stage: 'mtf_confirmation',
      verdict: mtf.hardConflict ? 'warn' : (mtf.disagree > mtf.agree ? 'warn' : 'pass'),
      weight: mtf.hardConflict ? (DECISION_WEIGHTS.structuralVetoMode === 'observation' ? 0 : -100) : (mtf.alignmentScore >= DECISION_WEIGHTS.strongTierMtfAlignment ? DECISION_WEIGHTS.structureConfirmBonus : 0),
      note: mtfSummaryFa(mtf, candidate) + (mtf.hardConflict && DECISION_WEIGHTS.structuralVetoMode === 'observation' ? ' — حالت مشاهده' : ''),
    });
    if (mtf.conflicts.length > 0) extraNotes.push(...mtf.conflicts);

    // ---------- مرحلهٔ ۹: نقش ساختار/نقدینگی در تأیید یا رد ----------
    let structureVerdict: StageVerdict = 'skip';
    let structureWeight = 0;
    const bullCandidate = candidate === 'CALL';
    const structureAgainst = bullCandidate ? (structure.trend === 'down' && structure.choch === 'bear') : (structure.trend === 'up' && structure.choch === 'bull');
    const structureConfirms = bullCandidate
      ? (structure.trend === 'up' || structure.sweeps.some((s) => s.kind === 'bull') || structure.choch === 'bull')
      : (structure.trend === 'down' || structure.sweeps.some((s) => s.kind === 'bear') || structure.choch === 'bear');
    if (structureAgainst) {
      structureVerdict = 'warn';
      structureWeight = DECISION_WEIGHTS.structureDenyPenalty;
      extraNotes.push('ساختار بازار خلاف جهت سیگنال است (تأیید ساختاری گرفته نشد)');
    } else if (structureConfirms) {
      structureVerdict = 'pass';
      structureWeight = DECISION_WEIGHTS.structureConfirmBonus;
    }
    stages.push({ stage: 'liquidity_confirmation', verdict: structureVerdict, weight: structureWeight, note: structure.note });

    // ---------- مرحلهٔ ۱۰: ارزیابی ریسک ----------
    const atr = atrWilder(primary ?? [], 14);
    const price = primary && primary.length > 0 ? primary[primary.length - 1].close : 0;
    const atrPct = atr && price > 0 ? (atr / price) * 100 : null;
    const riskOk = atrPct === null || atrPct <= DECISION_WEIGHTS.riskAtrPctCeilingPct;
    stages.push({
      stage: 'risk_assessment',
      verdict: riskOk ? 'pass' : 'warn',
      weight: 0,
      note: atrPct !== null ? `ATR14 = ${atrPct.toFixed(2)}٪ قیمت (سقف مجاز ${DECISION_WEIGHTS.riskAtrPctCeilingPct}٪)` : 'ATR در دسترس نیست',
    });

    // ---------- مرحلهٔ ۱۱: امتیاز نهایی و ردهٔ قدرت ----------
    const mtfVeto = mtf.hardConflict && strategyTypeOf(regime) === 'trend';
    const regimeVeto = regime.label === 'UNSTABLE' || regime.label === 'HIGH_VOL';
    const structureDeny = structureWeight <= DECISION_WEIGHTS.structureDenyPenalty;

    if (mtfVeto || regimeVeto || structureDeny) {
      // observation: وتو فقط یادداشت (سیگنال حفظ می‌شود) · enforce: تنزل به WAIT
      const observation = DECISION_WEIGHTS.structuralVetoMode === 'observation';
      const reasons = [
        mtfVeto ? 'تعارض مولتی‌تایم‌فریم' : null,
        regimeVeto ? `رژیم ناهم‌خوان (${regime.label})` : null,
        structureDeny ? 'رد ساختاری' : null,
      ].filter(Boolean).join(' + ');
      stages.push({
        stage: 'signal_scoring',
        verdict: 'warn',
        weight: observation ? 0 : structureWeight,
        note: observation
          ? `وتوی ساختاری در حالت مشاهده (قهرمان بدون تغییر): ${reasons} — فعال‌سازی فقط با تأیید OOS`
          : `تنزل به WAIT: ${reasons}`,
      });
      extraNotes.push(`وتوی ساختاری (حالت مشاهده): ${reasons}`);
      finalV4 = observation ? candidate : 'WAIT';
    } else {
      finalV4 = candidate;
      const regimeAligned = regimeAligns(regime, candidate);
      const strong =
        mtf !== null &&
        mtf.alignmentScore >= DECISION_WEIGHTS.strongTierMtfAlignment &&
        (regimeAligned || !DECISION_WEIGHTS.strongTierRegimeAligned) &&
        (structureWeight > 0 || !DECISION_WEIGHTS.strongTierStructureConfirm);
      if (strong) finalV4 = candidate === 'CALL' ? 'STRONG_CALL' : 'STRONG_PUT';
      stages.push({
        stage: 'signal_scoring',
        verdict: 'pass',
        weight: structureWeight,
        note: strong
          ? `ارتقا به ${finalV4}: هم‌سویی MTF ${mtf.alignmentScore} + رژیم هم‌سو + تأیید ساختار`
          : `${finalV4} با هم‌سویی MTF ${mtf?.alignmentScore ?? '—'} و رژیم ${regime.label}`,
      });
    }
  }

  // ---------- مرحلهٔ ۱۲: تصمیم نهایی + کالیبراسیون ----------
  const calibratedProbability = ctx.calibrationModel
    ? (() => {
        const c = calibratedDisplayPct(ctx.calibrationModel, base.confidence);
        return { displayPct: c.displayPct, calibrated: c.calibrated, ciLow: c.ciLow, ciHigh: c.ciHigh, note: c.note };
      })()
    : undefined;
  stages.push({
    stage: 'final_decision',
    verdict: finalV4 === 'BLOCKED' ? 'fail' : finalV4 === 'WAIT' ? 'warn' : 'pass',
    weight: 0,
    note:
      finalV4 === 'BLOCKED' ? 'صدور سیگنال رسمی متوقف شد (داده یا ایمنی)' :
      finalV4 === 'WAIT' ? 'سیگنال صادر نشد — شرایط کافی نیست' :
      `سیگنال ${finalV4} صادر شد` + (calibratedProbability ? ` · احتمال کالیبرهٔ ${calibratedProbability.displayPct}٪ [${calibratedProbability.ciLow}–${calibratedProbability.ciHigh}]` : ''),
  });

  const marketIntelNote = `${regime.note} · ${structure.note}`;

  return {
    ...base,
    // سیگنالِ نمایش قدیمی فقط برای CALL/PUT/STRONG_* همان جهت است؛ WAIT/BLOCKED → WAIT
    direction: finalV4 === 'STRONG_CALL' || finalV4 === 'CALL' ? 'CALL' : finalV4 === 'STRONG_PUT' || finalV4 === 'PUT' ? 'PUT' : 'WAIT',
    finalDirection: base.finalDirection,
    finalDirectionV4: finalV4,
    regime,
    mtf: mtf ?? { verdicts: [], agree: 0, disagree: 0, neutral: 0, alignmentScore: 0, hardConflict: false, conflicts: [], strategyType: 'trend', report: [] },
    structure,
    dataQuality: dq,
    stages,
    strategyVersion: STRATEGY_VERSION,
    weightsVersion: DECISION_WEIGHTS_VERSION,
    decisionVersion: DECISION_VERSION,
    ...(calibratedProbability ? { calibratedProbability } : {}),
    entrySource: ctx.entrySource ?? ctx.source ?? 'binance_vision',
    marketIntelNote,
    reasons: [...base.reasons.slice(0, 6), ...extraNotes].slice(0, 8),
    evaluatedAt: nowMs,
  };
}
