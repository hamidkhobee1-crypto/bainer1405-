/**
 * Strategy Intelligence Engine (v4.0.0) — §12 مأموریت.
 *
 * قوانین سخت:
 *  - هیچ مدلی بدون تأیید Out-of-Sample وارد تولید نمی‌شود (champion فقط با OOS عوض می‌شود).
 *  - مدل هرگز پارامترهای استراتژی زنده را خودکار تغییر نمی‌دهد — فقط «پیشنهاد» ثبت می‌کند.
 *  - نسخهٔ قبلی همیشه قابل بازیابی است (registry append-only + تاریخچه).
 */

export interface StrategyStats {
  n: number;
  wins: number;
  losses: number;
  ties: number;
  winRatePct: number | null;
  ciLowPct: number;
  ciHighPct: number;
  netExpectancyUnits: number | null;
  maxDrawdownUnits: number | null;
  coveragePct: number | null;
  byRegime?: Record<string, { n: number; winRatePct: number | null }>;
}

export interface StrategyVersionInfo {
  strategyId: string;
  version: string;
  weightsVersion: string;
  activatedAt: number;
  status: 'champion' | 'challenger' | 'retired';
  notes?: string;
}

export interface StrategyRegistry {
  strategies: StrategyVersionInfo[];
  log: Array<{ at: number; action: string; detail: string }>;
}

export function createRegistry(initial: StrategyVersionInfo): StrategyRegistry {
  return {
    strategies: [initial],
    log: [{ at: Date.now(), action: 'init', detail: `ثبت استراتژی ${initial.strategyId}@${initial.version} به‌عنوان ${initial.status}` }],
  };
}

/** ثبت نسخهٔ جدید — append-only؛ نسخهٔ قبلی retired نمی‌شود مگر با ارتقای OOS تأییدشده */
export function registerVersion(reg: StrategyRegistry, v: StrategyVersionInfo): StrategyRegistry {
  return {
    strategies: [...reg.strategies, v],
    log: [...reg.log, { at: Date.now(), action: 'register', detail: `${v.strategyId}@${v.version} ثبت شد (${v.status})` }],
  };
}

export interface PromotionDecision {
  promote: boolean;
  reason: string;
  /** شرط‌های سخت §12 */
  checks: Array<{ name: string; pass: boolean; detail: string }>;
}

/**
 * قاعدهٔ Champion/Challenger — ارتقا فقط با برتری OOS معنادار:
 * کران پایین ولسونِ challenger > کران پایین ولسونِ champion و n کافی.
 */
export function evaluatePromotion(
  champion: StrategyStats,
  challenger: StrategyStats,
  opts: { minSamples?: number; minCiLowMarginPct?: number } = {}
): PromotionDecision {
  const minSamples = opts.minSamples ?? 100;
  const margin = opts.minCiLowMarginPct ?? 1.0;
  const checks: PromotionDecision['checks'] = [
    { name: 'نمونهٔ کافی challenger', pass: challenger.n >= minSamples, detail: `${challenger.n} < ${minSamples}` },
    { name: 'نمونهٔ کافی champion', pass: champion.n >= minSamples, detail: `${champion.n} < ${minSamples}` },
    {
      name: 'کران پایین ولسون challenger بالاتر',
      pass: challenger.ciLowPct > champion.ciLowPct + margin,
      detail: `${challenger.ciLowPct.toFixed(1)}٪ در برابر ${champion.ciLowPct.toFixed(1)}٪ + حاشیهٔ ${margin}٪`,
    },
    {
      name: 'expectancy خالص غیرمنفی',
      pass: challenger.netExpectancyUnits !== null && challenger.netExpectancyUnits >= 0,
      detail: `${challenger.netExpectancyUnits ?? '—'} واحد`,
    },
  ];
  const promote = checks.every((c) => c.pass);
  return {
    promote,
    reason: promote
      ? 'برتری OOS معنادار — ارتقا تأیید می‌شود'
      : `ارتقا رد شد: ${checks.filter((c) => !c.pass).map((c) => c.name).join(' · ')}`,
    checks,
  };
}

/** Drift Detection — افت عملکرد زنده نسبت به مبنای OOS (z تقریبی دو نسبت) */
export interface DriftResult {
  drifted: boolean;
  severity: 'none' | 'watch' | 'degraded';
  recentWinRatePct: number;
  baselineWinRatePct: number;
  zScore: number;
  note: string;
}

export function detectDrift(
  baselineWinRatePct: number,
  baselineN: number,
  recentWins: number,
  recentN: number,
  opts: { watchZ?: number; degradedZ?: number } = {}
): DriftResult {
  const watchZ = opts.watchZ ?? 1.65;
  const degradedZ = opts.degradedZ ?? 2.33;
  if (recentN < 15 || baselineN < 50) {
    return {
      drifted: false, severity: 'none',
      recentWinRatePct: recentN > 0 ? Number(((recentWins / recentN) * 100).toFixed(1)) : 0,
      baselineWinRatePct,
      zScore: 0,
      note: 'نمونهٔ کافی برای تشخیص رانش نیست — پایش ادامه دارد',
    };
  }
  const p0 = baselineWinRatePct / 100;
  const p1 = recentWins / recentN;
  const pooled = ((p0 * baselineN) + (p1 * recentN)) / (baselineN + recentN);
  const se = Math.sqrt(pooled * (1 - pooled) * (1 / baselineN + 1 / recentN));
  const z = se > 0 ? (p1 - p0) / se : 0;
  const severity: DriftResult['severity'] = z <= -degradedZ ? 'degraded' : z <= -watchZ ? 'watch' : 'none';
  return {
    drifted: severity !== 'none',
    severity,
    recentWinRatePct: Number((p1 * 100).toFixed(1)),
    baselineWinRatePct,
    zScore: Number(z.toFixed(2)),
    note:
      severity === 'degraded'
        ? `افت معنادار دقت (z=${z.toFixed(2)}) — صدور پرریسک محدود و بازبینی استراتژی پیشنهاد می‌شود`
        : severity === 'watch'
        ? `هشدار رانش (z=${z.toFixed(2)}) — پایش تشدید شد`
        : `بدون رانش معنادار (z=${z.toFixed(2)})`,
  };
}

/** گزارش وضعیت رجیستری — برای UI و ممیزی */
export function registrySummaryFa(reg: StrategyRegistry): string {
  const champion = reg.strategies.find((s) => s.status === 'champion');
  const challengers = reg.strategies.filter((s) => s.status === 'challenger');
  return `قهرمان: ${champion ? `${champion.strategyId}@${champion.version}` : '—'} · رقیب: ${challengers.length} · رویدادها: ${reg.log.length}`;
}
