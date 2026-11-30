/**
 * کتابخانهٔ مشترک Replay — هر دو خط مبنا (3.0.1) و نسخهٔ 4.0.0 روی «همین» فیکسچر
 * و «همین» قواعد تسویه سنجیده می‌شوند تا مقایسه صادقانه باشد.
 *
 * قواعد ثابت:
 *  - تصمیم فقط روی کندل‌های بسته‌شده (isOfficialTrigger=false) — بدون نشت آینده.
 *  - ورود = open کندل هدف (مطابق قفلِ تولیدی) · خروج = close همان کندل.
 *  - داوری روی اعداد رُند‌شده به decimals دارایی؛ برابر = TIE (از نرخ برد کنار می‌رود، شمرده می‌شود).
 *  - ECE/Brier با نگاشت سادهٔ p = confidence/100 — همان ادعایی که کاربر از عدد اطمینان برداشت می‌کند.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { AssetConfig, Candle } from '../src/types/trading';
import { ASSETS } from '../src/constants/assets';

const here = dirname(fileURLToPath(import.meta.url));
export const FIXTURES_DIR = join(here, '..', 'tests', 'fixtures');

export interface ReplayTrade {
  targetTime: number;
  direction: 'CALL' | 'PUT';
  confidence: number;
  entry: number;
  close: number;
  status: 'WIN' | 'LOSS' | 'TIE';
}

export interface ReplayResult {
  symbol: string;
  tf: string;
  engine: string;
  evaluatedCandles: number;
  waits: number;
  signals: number;
  wins: number;
  losses: number;
  ties: number;
  winRatePct: number | null;
  wilsonLowPct: number;
  wilsonHighPct: number;
  callTotal: number;
  callWins: number;
  putTotal: number;
  putWins: number;
  avgConfidence: number;
  calibrationGapPct: number;
  ece10Pct: number;
  brier: number;
  coveragePct: number;
  netExpectancyPayout90: number;
  maxDrawdownUnits: number;
  longestLossStreak: number;
}

export function assetBySymbol(symbol: string): AssetConfig {
  const a = ASSETS.find((x) => x.id === symbol || x.binanceSymbol === symbol);
  if (!a) throw new Error(`unknown asset ${symbol}`);
  return a;
}

export function loadFixture(symbol: string, tf: string): Candle[] {
  const p = join(FIXTURES_DIR, `replay_${symbol}_${tf}.json`);
  const raw = JSON.parse(readFileSync(p, 'utf-8')) as { candles: Candle[] };
  return raw.candles;
}

/** بازهٔ اطمینان ۹۵٪ ولسون برای نسبت برد — همیشه همراه نرخ برد گزارش می‌شود */
export function wilson95(wins: number, n: number): { low: number; high: number } {
  if (n <= 0) return { low: 0, high: 0 };
  const z = 1.959963984540054;
  const p = wins / n;
  const denom = 1 + (z * z) / n;
  const center = p + (z * z) / (2 * n);
  const spread = z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n));
  return { low: ((center - spread) / denom) * 100, high: ((center + spread) / denom) * 100 };
}

export function quantize(v: number, decimals: number): number {
  return Number(v.toFixed(decimals));
}

export interface EngineFn {
  (asset: AssetConfig, candles: Candle[]): { direction: string; confidence: number } | null;
}

/**
 * اجرای Walk-Forward ساده روی فیکسچر — تعمیر نشتی: موتور فقط slice(0,i) را می‌بیند.
 * warmup=220 برای نیازِ EMA200 در هر دو موتور (تولیدی هم ۲۲۰ کندل می‌خواهد).
 */
export function runReplay(
  engine: EngineFn,
  symbol: string,
  tf: string,
  engineTag: string,
  opts: { warmup?: number } = {}
): ReplayResult {
  const warmup = opts.warmup ?? 220;
  const asset = assetBySymbol(symbol);
  const candles = loadFixture(symbol, tf);
  const trades: ReplayTrade[] = [];
  let waits = 0;

  for (let i = warmup; i < candles.length; i++) {
    const slice = candles.slice(0, i); // فقط گذشته
    if (slice.length < warmup) continue;
    const pred = engine(asset, slice);
    if (!pred || (pred.direction !== 'CALL' && pred.direction !== 'PUT')) {
      waits += 1;
      continue;
    }
    const target = candles[i];
    const entry = quantize(target.open, asset.decimals);
    const close = quantize(target.close, asset.decimals);
    const status: ReplayTrade['status'] =
      entry === close ? 'TIE' : pred.direction === 'CALL' ? (close > entry ? 'WIN' : 'LOSS') : close < entry ? 'WIN' : 'LOSS';
    trades.push({ targetTime: target.time, direction: pred.direction, confidence: pred.confidence, entry, close, status });
  }

  const wins = trades.filter((t) => t.status === 'WIN').length;
  const losses = trades.filter((t) => t.status === 'LOSS').length;
  const ties = trades.filter((t) => t.status === 'TIE').length;
  const settled = wins + losses;
  const winRatePct = settled > 0 ? (wins / settled) * 100 : null;
  const ci = wilson95(wins, settled);
  const avgConfidence = trades.length > 0 ? trades.reduce((a, t) => a + t.confidence, 0) / trades.length : 0;

  // ECE ده‌زبانه + Brier با p = conf/100 (تفسیر سادهٔ کاربر از عدد اطمینان)
  const bins = new Array(10).fill(0).map(() => ({ n: 0, pSum: 0, wins: 0 }));
  let brierSum = 0;
  for (const t of trades) {
    const p = Math.min(1, Math.max(0, t.confidence / 100));
    const y = t.status === 'WIN' ? 1 : 0;
    const bin = bins[Math.min(9, Math.max(0, Math.floor(p * 10)))];
    bin.n += 1; bin.pSum += p; bin.wins += y;
    brierSum += (p - y) * (p - y);
  }
  const ece =
    trades.length > 0
      ? bins.reduce((acc, b) => (b.n === 0 ? acc : acc + (b.n / trades.length) * Math.abs(b.wins / b.n - b.pSum / b.n)), 0) * 100
      : 0;

  // سود خالص مدل پرداخت ثابت — payout 0.90، TIE بازپرداخت صفر، بدون هزینه (مبنای مشترک)
  const netPnL = wins * 0.9 - losses;
  const equity: number[] = [];
  let eq = 0, peak = 0, maxDD = 0, streak = 0, worst = 0;
  for (const t of trades) {
    if (t.status === 'WIN') eq += 0.9;
    else if (t.status === 'LOSS') eq -= 1;
    else eq += 0; // TIE بازپرداخت صفر
    equity.push(eq);
    if (eq > peak) peak = eq;
    if (peak - eq > maxDD) maxDD = peak - eq;
    if (t.status === 'LOSS') { streak += 1; if (streak > worst) worst = streak; }
    else if (t.status === 'WIN') streak = 0;
  }

  return {
    symbol,
    tf,
    engine: engineTag,
    evaluatedCandles: candles.length - warmup,
    waits,
    signals: trades.length,
    wins,
    losses,
    ties,
    winRatePct: winRatePct === null ? null : Number(winRatePct.toFixed(1)),
    wilsonLowPct: Number(ci.low.toFixed(1)),
    wilsonHighPct: Number(ci.high.toFixed(1)),
    callTotal: trades.filter((t) => t.direction === 'CALL').length,
    callWins: trades.filter((t) => t.direction === 'CALL' && t.status === 'WIN').length,
    putTotal: trades.filter((t) => t.direction === 'PUT').length,
    putWins: trades.filter((t) => t.direction === 'PUT' && t.status === 'WIN').length,
    avgConfidence: Number(avgConfidence.toFixed(1)),
    calibrationGapPct: Number((avgConfidence - (winRatePct ?? 0)).toFixed(1)),
    ece10Pct: Number(ece.toFixed(1)),
    brier: trades.length > 0 ? Number((brierSum / trades.length).toFixed(4)) : 0,
    coveragePct: Number(((trades.length / (candles.length - warmup)) * 100).toFixed(1)),
    netExpectancyPayout90: trades.length > 0 ? Number((netPnL / trades.length).toFixed(4)) : 0,
    maxDrawdownUnits: Number(maxDD.toFixed(2)),
    longestLossStreak: worst,
  };
}
