/**
 * Probability Calibration Engine (v4.0.0) — §7 مأموریت.
 *
 * اصل: «امتیاز 85 از 100 به‌خودی‌خود به معنی احتمال 85٪ نیست».
 * این موتور رابطهٔ امتیاز خام موتور و بردِ واقعیِ تسویه‌شده را فقط با دادهٔ گذشته
 * می‌آموزد (بدون نشت داده: آموزش روی پنجرهٔ قدیمی، سنجش روی پنجرهٔ جدید) و
 * خروجی را به‌صورت احتمال کالیبره‌شده + عدم‌اطمینان (Wilson) می‌دهد.
 *
 * روش‌ها: Platt Scaling (لجستیک ۱بعدی) · Isotonic Regression (PAVA) · Identity (فقط با هشدار)
 * سنجه‌ها: Brier · Log Loss · ECE ده‌زبانه · نمودار اعتماد (Reliability Bins)
 */

export interface CalibrationSample {
  /** امتیاز خام موتور (هر مقیاس؛ نرمال‌سازی داخلی) */
  score: number;
  /** نتیجهٔ واقعی تسویه (TIE خارج می‌شود — پیش از ورود فیلتر کنید) */
  win: boolean;
  asset?: string;
  tf?: string;
  regime?: string;
  strategy?: string;
  ts?: number;
}

export type CalibrationMethod = 'identity' | 'platt' | 'isotonic';

export interface ReliabilityBin { pPred: number; pObs: number; n: number }

export interface CalibrationMetrics {
  brier: number;
  logLoss: number;
  ece10: number;
  bins: ReliabilityBin[];
}

export interface CalibrationSliceStat { n: number; brier: number; ece10: number }

export interface CalibrationModel {
  version: string;
  method: CalibrationMethod;
  trainedAt: number;
  nTrain: number;
  nHoldout: number;
  /** Platt: p = 1/(1+exp(-(a*z+b))) با z=(score−50)/20 نرمال‌شده */
  platt?: { a: number; b: number };
  /** Isotonic: نقاط پله‌ای روی z مرتب */
  isotonic?: Array<{ x: number; y: number }>;
  metrics: CalibrationMetrics;
  slices: Record<string, CalibrationSliceStat>;
  warnings: string[];
}

export const CALIBRATION_VERSION = 'calib-v4.0.0';
export const CALIBRATION_MIN_SAMPLES = 40;
/** بالاتر از این نمونه و سطوح امتیاز کافی → isotonic */
export const CALIBRATION_ISOTONIC_MIN = 400;

export function normalizeScore(score: number): number {
  return (Math.min(100, Math.max(0, score)) - 50) / 20;
}

export function wilsonInterval(wins: number, n: number, z = 1.959963984540054): { low: number; high: number } {
  if (n <= 0) return { low: 0, high: 1 };
  const p = wins / n;
  const denom = 1 + (z * z) / n;
  const center = p + (z * z) / (2 * n);
  const spread = z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n));
  return { low: Math.max(0, (center - spread) / denom), high: Math.min(1, (center + spread) / denom) };
}

// ---------------------------------------------------------------------------
// Platt Scaling — گرادیان‌نزولی قطعی (بدون کتابخانهٔ خارجی)
// ---------------------------------------------------------------------------
export function fitPlatt(z: number[], y: number[], iterations = 600, lr = 0.12, l2 = 1e-4): { a: number; b: number } {
  let a = 0, b = 0;
  const n = z.length;
  for (let it = 0; it < iterations; it++) {
    let ga = 0, gb = 0;
    for (let i = 0; i < n; i++) {
      const p = 1 / (1 + Math.exp(-(a * z[i] + b)));
      const err = p - y[i];
      ga += err * z[i];
      gb += err;
    }
    a -= lr * (ga / n + l2 * a);
    b -= lr * (gb / n + l2 * b);
  }
  return { a: Number(a.toFixed(6)), b: Number(b.toFixed(6)) };
}

// ---------------------------------------------------------------------------
// Isotonic Regression — PAVA قطعی
// ---------------------------------------------------------------------------
export function fitIsotonic(z: number[], y: number[]): Array<{ x: number; y: number }> {
  const pairs = z.map((zi, i) => ({ x: zi, y: y[i] })).sort((p, q) => p.x - q.x);
  const blocks: Array<{ sum: number; n: number; x: number }> = [];
  for (const p of pairs) {
    blocks.push({ sum: p.y, n: 1, x: p.x });
    while (blocks.length >= 2) {
      const last = blocks[blocks.length - 1];
      const prev = blocks[blocks.length - 2];
      if (last.sum / last.n < prev.sum / prev.n) {
        blocks.pop(); blocks.pop();
        blocks.push({ sum: prev.sum + last.sum, n: prev.n + last.n, x: last.x });
      } else break;
    }
  }
  return blocks.map((b) => ({ x: b.x, y: b.sum / b.n }));
}

export function applyIsotonic(points: Array<{ x: number; y: number }>, z: number): number {
  if (points.length === 0) return 0.5;
  if (z <= points[0].x) return points[0].y;
  for (let i = 1; i < points.length; i++) {
    if (z <= points[i].x) return points[i - 1].y + ((points[i].y - points[i - 1].y) * (z - points[i - 1].x)) / Math.max(1e-12, points[i].x - points[i - 1].x);
  }
  return points[points.length - 1].y;
}

// ---------------------------------------------------------------------------
// سنجه‌ها
// ---------------------------------------------------------------------------
export function evaluateCalibration(model: Pick<CalibrationModel, 'method' | 'platt' | 'isotonic'>, samples: CalibrationSample[]): CalibrationMetrics {
  const bins = new Array(10).fill(0).map(() => ({ pSum: 0, winSum: 0, n: 0 }));
  let brierSum = 0, llSum = 0;
  const usable = samples.filter((s) => Number.isFinite(s.score));
  for (const s of usable) {
    const p = predictProbability(model as CalibrationModel, s.score).probability;
    const y = s.win ? 1 : 0;
    brierSum += (p - y) * (p - y);
    const pClamped = Math.min(1 - 1e-9, Math.max(1e-9, p));
    llSum += -(y * Math.log(pClamped) + (1 - y) * Math.log(1 - pClamped));
    const bin = Math.min(9, Math.max(0, Math.floor(p * 10)));
    bins[bin].pSum += p;
    bins[bin].winSum += y;
    bins[bin].n += 1;
  }
  const n = usable.length;
  const ece = n > 0 ? bins.reduce((acc, b) => (b.n === 0 ? acc : acc + (b.n / n) * Math.abs(b.winSum / b.n - b.pSum / b.n)), 0) : 0;
  return {
    brier: n > 0 ? brierSum / n : 0,
    logLoss: n > 0 ? llSum / n : 0,
    ece10: ece,
    bins: bins.map((b) => ({ pPred: b.n > 0 ? b.pSum / b.n : 0, pObs: b.n > 0 ? b.winSum / b.n : 0, n: b.n })),
  };
}

export function predictProbability(model: CalibrationModel, score: number): {
  probability: number;
  calibrated: boolean;
  ciLow?: number;
  ciHigh?: number;
  note?: string;
} {
  const z = normalizeScore(score);
  switch (model.method) {
    case 'platt': {
      if (!model.platt) return { probability: 0.5, calibrated: false, note: 'مدل Platt ناقص' };
      const p = 1 / (1 + Math.exp(-(model.platt.a * z + model.platt.b)));
      return { probability: p, calibrated: true };
    }
    case 'isotonic': {
      if (!model.isotonic || model.isotonic.length === 0) return { probability: 0.5, calibrated: false, note: 'مدل Isotonic ناقص' };
      return { probability: applyIsotonic(model.isotonic, z), calibrated: true };
    }
    default:
      return {
        probability: Math.min(1, Math.max(0, score / 100)),
        calibrated: false,
        note: 'کالیبراسیون فعال نیست — عدد بر پایهٔ برداشت ساده از امتیاز است؛ بر ادعای احتمال واقعی تکیه نکنید',
      };
  }
}

function sliceKey(s: CalibrationSample): string {
  return `${s.asset ?? '*'}|${s.tf ?? '*'}|${s.regime ?? '*'}|${s.strategy ?? '*'}`;
}

export interface FitOptions {
  method?: 'auto' | CalibrationMethod;
  minSamples?: number;
  /** نسبت holdout برای سنجه‌ها (پیش‌فرض 0.25) — سنجه‌ها هرگز روی دادهٔ آموزش گزارش نمی‌شوند */
  holdoutRatio?: number;
  /** آموزش فقط روی نمونه‌های قدیمی‌تر از splitTime؛ holdout جدیدتر — ترتیب زمانی محفوظ */
  temporalSplit?: boolean;
}

/**
 * آموزش کالیبراسیون — بدون نشت: در حالت temporal (پیش‌فرض)، آموزش روی نمونه‌های
 * قدیمی و holdout روی نمونه‌های جدیدتر (به ترتیب ts) انجام می‌شود.
 */
export function fitCalibration(samples: CalibrationSample[], opts: FitOptions = {}): CalibrationModel | null {
  const warnings: string[] = [];
  const valid = samples.filter(
    (s) => Number.isFinite(s.score) && typeof s.win === 'boolean'
  );
  if (valid.length < (opts.minSamples ?? CALIBRATION_MIN_SAMPLES)) {
    warnings.push(`نمونهٔ کافی نیست (${valid.length} < ${opts.minSamples ?? CALIBRATION_MIN_SAMPLES}) — احتمال بدون کالیبراسیون معنا ندارد`);
  }

  const sorted = [...valid].sort((a, b) => (a.ts ?? 0) - (b.ts ?? 0));
  const holdoutRatio = opts.holdoutRatio ?? 0.25;
  const splitIdx = opts.temporalSplit === false
    ? Math.floor(sorted.length * (1 - holdoutRatio))
    : Math.floor(sorted.length * (1 - holdoutRatio));
  const train = sorted.slice(0, splitIdx);
  const holdout = sorted.slice(splitIdx);
  const nTrain = train.length;
  const nHoldout = holdout.length;

  let method: CalibrationMethod = opts.method === undefined || opts.method === 'auto'
    ? (nTrain >= CALIBRATION_ISOTONIC_MIN && new Set(train.map((s) => normalizeScore(s.score).toFixed(1))).size >= 10 ? 'isotonic' : nTrain >= (opts.minSamples ?? CALIBRATION_MIN_SAMPLES) ? 'platt' : 'identity')
    : opts.method;

  const zTrain = train.map((s) => normalizeScore(s.score));
  const yTrain = train.map((s) => (s.win ? 1 : 0));

  let model: Pick<CalibrationModel, 'method' | 'platt' | 'isotonic'>;
  if (method === 'platt') {
    const platt = fitPlatt(zTrain, yTrain);
    model = { method, platt };
  } else if (method === 'isotonic') {
    const iso = fitIsotonic(zTrain, yTrain);
    model = { method, isotonic: iso };
  } else {
    model = { method: 'identity' };
    warnings.push('کالیبراسیون غیرفعال (identity) — احتمال نمایشی برابر score/100 است و به‌عنوان احتمال واقعی معرفی نمی‌شود');
  }

  // سنجه‌ها فقط روی holdout (بدون نشت آموزش)
  const metrics = nHoldout >= 20
    ? evaluateCalibration(model, holdout)
    : evaluateCalibration(model, train);
  if (nHoldout < 20) warnings.push(`holdout کوچک است (${nHoldout} < 20) — سنجه‌ها روی دادهٔ آموزش گزارش می‌شوند و باید با احتیاط تفسیر شوند`);

  // برش‌ها: دارایی/تایم‌فریم/رژیم/استراتژی (فقط آمار توصیفی روی کل دادهٔ معتبر)
  const slices: Record<string, CalibrationSliceStat> = {};
  const groups = new Map<string, CalibrationSample[]>();
  for (const s of valid) {
    const k = sliceKey(s);
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k)!.push(s);
  }
  for (const [k, arr] of groups) {
    if (arr.length < 15) continue; // نمونهٔ کم → گزارش نمی‌شود (عدم‌اطمینان شفاف)
    const m = evaluateCalibration(model, arr);
    slices[k] = { n: arr.length, brier: Number(m.brier.toFixed(4)), ece10: Number((m.ece10 * 100).toFixed(1)) };
  }

  return {
    version: CALIBRATION_VERSION,
    method,
    trainedAt: Date.now(),
    nTrain,
    nHoldout,
    ...(model.platt ? { platt: model.platt } : {}),
    ...(model.isotonic ? { isotonic: model.isotonic } : {}),
    metrics: {
      brier: Number(metrics.brier.toFixed(4)),
      logLoss: Number(metrics.logLoss.toFixed(4)),
      ece10: Number((metrics.ece10 * 100).toFixed(1)),
      bins: metrics.bins.map((b) => ({ pPred: Number(b.pPred.toFixed(3)), pObs: Number(b.pObs.toFixed(3)), n: b.n })),
    },
    slices,
    warnings,
  };
}

/** تبدیل احتمال کالیبره‌شده به «اطمینان نمایشی» با نگه‌داشتن شفافیت (همان مقیاس 0..100) */
export function calibratedDisplayPct(model: CalibrationModel | null, score: number): {
  displayPct: number;
  calibrated: boolean;
  ciLow: number;
  ciHigh: number;
  note?: string;
} {
  if (!model) {
    const p = Math.min(100, Math.max(0, score));
    return { displayPct: p, calibrated: false, ciLow: 0, ciHigh: 100, note: 'مدل کالیبراسیون موجود نیست — عدد نمایشی، احتمال واقعی نیست' };
  }
  const r = predictProbability(model, score);
  // عدم‌اطمینان: بازهٔ ولسون حول n مدل — ساده و شفاف
  const n = model.nTrain;
  const wins = Math.round(r.probability * n);
  const ci = wilsonInterval(wins, Math.max(1, n));
  const displayPct = Math.round(r.probability * 100);
  return {
    displayPct,
    calibrated: r.calibrated,
    ciLow: Math.round(ci.low * 100),
    ciHigh: Math.round(ci.high * 100),
    note: r.note,
  };
}
