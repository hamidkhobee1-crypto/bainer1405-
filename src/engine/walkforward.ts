/**
 * walkforward.ts — اعتبارسنجی آماری Walk-Forward (v2.2.0)
 *
 * بازچینی صادقانهٔ موتور روی همان کندل‌های تاریخی:
 * برای هر کندل بسته‌شدهٔ i، موتور فقط با دادهٔ قبل از کندل i اجرا می‌شود
 * (isOfficialTrigger=false) و پیش‌بینی با کندل i (open→close) تسویه می‌شود —
 * بدون نشت آینده (look-ahead bias صفر).
 *
 * خروجی: نرخ برد، بازهٔ اطمینان ۹۵٪ (بوت‌استرپ ۱۰۰۰ نمونه)، شکاف کالیبراسیون
 * (اعتماد اعلامی منهای برد واقعی)، منحنی رشد تجمعی، حداکثر افت سرمایه و
 * طولانی‌ترین رشته‌های برد/باخت.
 *
 * noQA: کندل دوجی (close == open) «باخت» شمرده می‌شود — مطابق نسخهٔ اصلی
 * Walk-Forward و سخت‌گیرانه‌تر از تسویهٔ زنده (که TIE می‌دهد).
 */

import type { AssetConfig, Candle, MarketDataSource } from '../types/trading';
import { runQuantEngine } from './quantEngine';

export interface WalkForwardTrade {
  targetTime: number;
  direction: 'CALL' | 'PUT';
  confidence: number;
  win: boolean;
}

export interface WalkForwardResult {
  assetId: string;
  evaluated: number; // معاملات تسویه‌شده (CALL/PUT)
  waits: number; // کندل‌هایی که موتور WAIT گفت
  wins: number;
  losses: number;
  hitRatePct: number;
  ciLowPct: number;
  ciHighPct: number;
  avgConfidence: number;
  calibrationGapPct: number; // مثبت = اعتماد بیشتر از واقعیت
  callTotal: number;
  callWins: number;
  putTotal: number;
  putWins: number;
  equityCurve: number[]; // واحد خالص تجمعی (+1 برد / −1 باخت)
  maxDrawdownUnits: number;
  longestWinStreak: number;
  longestLossStreak: number;
  lookback: number;
  evaluatedAt: number;
}

/** بوت‌استرپ صدکی با PRNG قطعی (mulberry32) — بازهٔ ۹۵٪ صدکی */
function bootstrapCI(outcomes: boolean[], iterations = 1000): { low: number; high: number } {
  const n = outcomes.length;
  if (n === 0) return { low: 0, high: 0 };
  let seed = 0x9e3779b9 ^ n;
  const rand = () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };

  const rates: number[] = [];
  for (let it = 0; it < iterations; it++) {
    let wins = 0;
    for (let i = 0; i < n; i++) {
      if (outcomes[(rand() * n) | 0]) wins++;
    }
    rates.push((wins / n) * 100);
  }
  rates.sort((a, b) => a - b);
  const q = (p: number) =>
    rates[Math.min(rates.length - 1, Math.max(0, Math.floor(p * rates.length)))];
  return { low: q(0.025), high: q(0.975) };
}

/**
 * اجرای Walk-Forward روی کندل‌های بسته‌شدهٔ اخیر.
 * lookback: تعداد کندل هدف ارزیابی‌شده (پیش‌فرض ۱۱۰) · warmup: حداقل کندل
 * تاریخی برای اولین پیش‌بینی (پیش‌فرض ۷۰ — لایه‌های موتور روی دادهٔ کم
 * fail-open می‌شوند و خروجی نامعتبر نمی‌دهند).
 */
export function runWalkForwardBacktest(
  asset: AssetConfig,
  rawCandles: Candle[],
  opts: { lookback?: number; warmup?: number; source?: MarketDataSource } = {}
): WalkForwardResult | null {
  const lookback = opts.lookback ?? 110;
  const warmup = opts.warmup ?? 70;
  const source = opts.source ?? 'binance_vision';

  // فقط کندل‌های بسته‌شده؛ کندل در حال شکل‌گیری حذف می‌شود
  const closed = rawCandles.length >= 2 ? rawCandles.slice(0, -1) : [];
  if (closed.length < warmup + 10) return null;

  const startIdx = Math.max(warmup, closed.length - lookback);
  const trades: WalkForwardTrade[] = [];
  let waits = 0;

  for (let i = startIdx; i < closed.length; i++) {
    const slice = closed.slice(0, i);
    if (slice.length < warmup) continue;
    const pred = runQuantEngine(asset, slice, source, false);
    const target = closed[i];
    if (pred.direction !== 'CALL' && pred.direction !== 'PUT') {
      waits += 1;
      continue;
    }
    const win =
      pred.direction === 'CALL'
        ? target.close > target.open
        : target.close < target.open;
    trades.push({ targetTime: target.time, direction: pred.direction, confidence: pred.confidence, win });
  }

  if (trades.length < 8) return null;

  const wins = trades.filter((t) => t.win).length;
  const losses = trades.length - wins;
  const hitRatePct = (wins / trades.length) * 100;
  const avgConfidence = trades.reduce((a, t) => a + t.confidence, 0) / trades.length;
  const ci = bootstrapCI(trades.map((t) => t.win));
  const callTrades = trades.filter((t) => t.direction === 'CALL');
  const putTrades = trades.filter((t) => t.direction === 'PUT');

  const equityCurve: number[] = [];
  let equity = 0;
  let peak = 0;
  let maxDrawdown = 0;
  let winStreak = 0;
  let lossStreak = 0;
  let longestWinStreak = 0;
  let longestLossStreak = 0;
  for (const t of trades) {
    equity += t.win ? 1 : -1;
    equityCurve.push(equity);
    if (equity > peak) peak = equity;
    const dd = peak - equity;
    if (dd > maxDrawdown) maxDrawdown = dd;
    if (t.win) {
      winStreak += 1;
      lossStreak = 0;
      if (winStreak > longestWinStreak) longestWinStreak = winStreak;
    } else {
      lossStreak += 1;
      winStreak = 0;
      if (lossStreak > longestLossStreak) longestLossStreak = lossStreak;
    }
  }

  return {
    assetId: asset.id,
    evaluated: trades.length,
    waits,
    wins,
    losses,
    hitRatePct: Number(hitRatePct.toFixed(1)),
    ciLowPct: Number(ci.low.toFixed(1)),
    ciHighPct: Number(ci.high.toFixed(1)),
    avgConfidence: Number(avgConfidence.toFixed(1)),
    calibrationGapPct: Number((avgConfidence - hitRatePct).toFixed(1)),
    callTotal: callTrades.length,
    callWins: callTrades.filter((t) => t.win).length,
    putTotal: putTrades.length,
    putWins: putTrades.filter((t) => t.win).length,
    equityCurve,
    maxDrawdownUnits: maxDrawdown,
    longestWinStreak,
    longestLossStreak,
    lookback,
    evaluatedAt: Date.now(),
  };
}
