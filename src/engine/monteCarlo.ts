/**
 * Monte Carlo Simulation Engine (v4.0.0) — §10 مأموریت.
 *
 * خروجی این ماژول «شبیه‌سازی آماری» است، نه پیش‌بینی آینده.
 * وابستگی زمانی با Block Bootstrap (طول بلوک ≈ √n) پوشش داده می‌شود؛
 * PRNG قطعی (mulberry32) برای تکرارپذیری کامل.
 */

import { maxDrawdown } from './indicators';

export interface MonteCarloOptions {
  iterations?: number;
  /** نسبت پرداخت ثابت (پیش‌فرض 0.9) */
  payoutRatio?: number;
  /** طول بلوک برای bootstrap؛ 0 یا نامشخص = خودکار √n */
  blockLength?: number;
  seed?: number;
  /** آستانهٔ افت سرمایه برای احتمال عبور (واحد) */
  drawdownThresholdUnits?: number;
}

export interface MonteCarloResult {
  method: 'iid-bootstrap' | 'block-bootstrap';
  iterations: number;
  nTrades: number;
  sourceWinRatePct: number;
  expectedNetUnits: number;
  drawdown: { p50: number; p90: number; p95: number; p99: number };
  probMaxDDBeyond: number;
  probLossStreakAtLeast: Record<number, number>;
  netProfit: { p5: number; p50: number; p95: number };
  /** نمونهٔ منحنی سرمایه برای رسم (حداکثر ۲۰۰ نقطه در هر مسیر؛ ۲۰ مسیر) */
  sampleEquityPaths: number[][];
  note: string;
}

function mulberry32(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function runMonteCarlo(
  outcomes: Array<'WIN' | 'LOSS' | 'TIE'>,
  opts: MonteCarloOptions = {}
): MonteCarloResult | null {
  const settled = outcomes.filter((o) => o !== 'TIE');
  const n = settled.length;
  if (n < 10) return null;

  const iterations = Math.min(20000, Math.max(500, opts.iterations ?? 2000));
  const payout = opts.payoutRatio ?? 0.9;
  const rand = mulberry32(opts.seed ?? 0x0a4c41);
  const ddThreshold = opts.drawdownThresholdUnits ?? 10;

  const blockLen = opts.blockLength && opts.blockLength > 0
    ? Math.min(n, opts.blockLength)
    : Math.max(1, Math.min(50, Math.round(Math.sqrt(n))));
  const method: MonteCarloResult['method'] = blockLen > 1 ? 'block-bootstrap' : 'iid-bootstrap';

  const wins = settled.filter((o) => o === 'WIN').length;
  const sourceWinRate = (wins / n) * 100;

  const dds: number[] = [];
  const streaksMax: number[] = [];
  const netProfits: number[] = [];
  const samplePaths: number[][] = [];

  for (let it = 0; it < iterations; it++) {
    const seq: Array<'WIN' | 'LOSS'> = [];
    if (method === 'iid-bootstrap') {
      for (let i = 0; i < n; i++) seq.push(settled[(rand() * n) | 0]);
    } else {
      while (seq.length < n) {
        const start = (rand() * n) | 0;
        for (let b = 0; b < blockLen && seq.length < n; b++) {
          seq.push(settled[(start + b) % n]);
        }
      }
    }
    let eq = 0, peak = 0, dd = 0, streak = 0, maxStreak = 0;
    const path: number[] = [];
    for (const o of seq) {
      eq += o === 'WIN' ? payout : -1;
      path.push(eq);
      if (eq > peak) peak = eq;
      if (peak - eq > dd) dd = peak - eq;
      if (o === 'LOSS') { streak += 1; if (streak > maxStreak) maxStreak = streak; }
      else streak = 0;
    }
    dds.push(dd);
    streaksMax.push(maxStreak);
    netProfits.push(eq);
    if (it < 20) {
      const stride = Math.max(1, Math.floor(path.length / 200));
      samplePaths.push(path.filter((_, i) => i % stride === 0));
    }
  }

  const quantile = (arr: number[], q: number) => {
    const s = [...arr].sort((a, b) => a - b);
    const idx = Math.min(s.length - 1, Math.max(0, Math.floor(q * s.length)));
    return s[idx];
  };
  const probStreak = (k: number) => streaksMax.filter((s) => s >= k).length / iterations;
  const net = netProfits.reduce((a, b) => a + b, 0) / iterations;

  return {
    method,
    iterations,
    nTrades: n,
    sourceWinRatePct: Number(sourceWinRate.toFixed(1)),
    expectedNetUnits: Number(net.toFixed(2)),
    drawdown: {
      p50: Number(quantile(dds, 0.5).toFixed(1)),
      p90: Number(quantile(dds, 0.9).toFixed(1)),
      p95: Number(quantile(dds, 0.95).toFixed(1)),
      p99: Number(quantile(dds, 0.99).toFixed(1)),
    },
    probMaxDDBeyond: Number(dds.filter((d) => d >= ddThreshold).length / iterations),
    probLossStreakAtLeast: {
      3: Number(probStreak(3).toFixed(3)),
      5: Number(probStreak(5).toFixed(3)),
      8: Number(probStreak(8).toFixed(3)),
      10: Number(probStreak(10).toFixed(3)),
    },
    netProfit: {
      p5: Number(quantile(netProfits, 0.05).toFixed(1)),
      p50: Number(quantile(netProfits, 0.5).toFixed(1)),
      p95: Number(quantile(netProfits, 0.95).toFixed(1)),
    },
    sampleEquityPaths: samplePaths,
    note: `شبیه‌سازی ${method} با ${iterations} تکرار روی ${n} نتیجهٔ تسویه‌شده — خروجی آماری است، نه پیش‌بینی آینده (payout ${payout})`,
  };
}

/** حساسیت سود به نرخ برد و نسبت پرداخت — جدول §10 */
export function payoutSensitivityGrid(winRatePct: number, payoutRatios: number[] = [0.75, 0.8, 0.85, 0.9, 0.95]): Array<{ payout: number; expectancyUnits: number; breakEvenWinRatePct: number }> {
  const p = winRatePct / 100;
  return payoutRatios.map((r) => ({
    payout: r,
    expectancyUnits: Number((p * r - (1 - p)).toFixed(4)),
    breakEvenWinRatePct: Number(((1 / (1 + r)) * 100).toFixed(1)),
  }));
}

export { maxDrawdown };
