/**
 * Net Performance Engine (v4.0.0) — §11 مأموریت.
 *
 * سود ناخالص و خالص جدا گزارش می‌شوند؛ مدل پرداخت ثابت:
 *   Break-even Win Rate = 1 / (1 + Net Payout Ratio)
 * هزینه‌ها (کارمزد/اسپرد/سرکشی) جدا از payout مدل می‌شوند و در گزارش شفاف‌اند.
 */

import type { SignalRecord } from '../types/trading';

export interface CostParams {
  /** درصد کارمزد دوطرفهٔ معامله (نسبت به مبلغ معامله) */
  feePct?: number;
  /** اسپرد مؤثر ٪ (نیمی از هزینهٔ ورود+خروج) */
  spreadPct?: number;
  /** سرکشی اجرا ٪ */
  slippagePct?: number;
  /** تأخیر اجرا بر حسب ms — فقط گزارشی (برای ارزیابی ورود در کندل هدف) */
  executionDelayMs?: number;
}

export interface PayoutModel {
  /** نسبت پرداخت ثابت موفقیت (مثلاً 0.9 = ۹۰٪ سود) */
  payoutRatio: number;
  /** بازپرداخت TIE (پیش‌فرض 0 = برگشت کامل اصل) */
  tieRefundRatio: number;
}

export const DEFAULT_PAYOUT: PayoutModel = { payoutRatio: 0.9, tieRefundRatio: 0 };

/** نرخ برد سربه‌سیر برای مدل پرداخت ثابت (بدون هزینهٔ لحاظ‌شده) */
export function breakEvenWinRate(payout: PayoutModel = DEFAULT_PAYOUT): number {
  return 1 / (1 + payout.payoutRatio);
}

/** درصد سربه‌سیر پس از هزینه‌ها: هزینهٔ کل ٪ از مبلغ معامله، در برد و باخت هزینه می‌شود */
export function totalCostPct(costs: CostParams = {}): number {
  return (costs.feePct ?? 0) + (costs.spreadPct ?? 0) + (costs.slippagePct ?? 0);
}

export function breakEvenWinRateWithCosts(payout: PayoutModel = DEFAULT_PAYOUT, costs: CostParams = {}): number {
  // هزینهٔ کل به‌صورت کسری از واحد ریسک (1 واحد) — برد p×payout − (1−p) − cost باید صفر شود
  const c = totalCostPct(costs) / 100;
  return (1 + c) / (1 + payout.payoutRatio);
}

export interface NetTradeOutcome { status: 'WIN' | 'LOSS' | 'TIE'; pnlUnits: number; grossPnlUnits: number }

export function settlePnl(status: 'WIN' | 'LOSS' | 'TIE', payout: PayoutModel = DEFAULT_PAYOUT, costs: CostParams = {}): NetTradeOutcome {
  const c = totalCostPct(costs) / 100;
  if (status === 'WIN') return { status, grossPnlUnits: payout.payoutRatio, pnlUnits: payout.payoutRatio - c };
  if (status === 'LOSS') return { status, grossPnlUnits: -1, pnlUnits: -1 - c };
  return { status, grossPnlUnits: 0, pnlUnits: payout.tieRefundRatio === 0 ? 0 : payout.tieRefundRatio - c };
}

export interface NetPerformanceReport {
  trades: number;
  wins: number;
  losses: number;
  ties: number;
  winRatePct: number | null;
  breakEvenPct: number;
  breakEvenWithCostsPct: number;
  grossExpectancyUnits: number;
  netExpectancyUnits: number;
  netProfitUnits: number;
  maxDrawdownUnits: number;
  payout: PayoutModel;
  costs: CostParams;
  /** آیا نرخ برد از سربه‌سیرِ خالص با فاصلهٔ اطمینان جدا می‌شود؟ */
  profitable: boolean | null;
}

export function computeNetPerformance(
  records: Array<Pick<SignalRecord, 'status'>>,
  payout: PayoutModel = DEFAULT_PAYOUT,
  costs: CostParams = {},
  ordered = true
): NetPerformanceReport {
  const wins = records.filter((r) => r.status === 'WIN').length;
  const losses = records.filter((r) => r.status === 'LOSS').length;
  const ties = records.filter((r) => r.status === 'TIE').length;
  const settled = wins + losses;
  const winRatePct = settled > 0 ? (wins / settled) * 100 : null;
  const pnlList: number[] = [];
  const grossList: number[] = [];
  for (const r of records) {
    if (r.status === 'PENDING') continue;
    const o = settlePnl(r.status, payout, costs);
    pnlList.push(o.pnlUnits);
    grossList.push(o.grossPnlUnits);
  }
  const netExpectancy = pnlList.length > 0 ? pnlList.reduce((a, b) => a + b, 0) / pnlList.length : 0;
  const grossExpectancy = grossList.length > 0 ? grossList.reduce((a, b) => a + b, 0) / grossList.length : 0;
  let eq = 0, peak = 0, dd = 0;
  if (ordered) {
    for (const x of pnlList) {
      eq += x;
      if (eq > peak) peak = eq;
      if (peak - eq > dd) dd = peak - eq;
    }
  }
  const be = breakEvenWinRate(payout) * 100;
  const beCosts = breakEvenWinRateWithCosts(payout, costs) * 100;
  return {
    trades: records.filter((r) => r.status !== 'PENDING').length,
    wins, losses, ties,
    winRatePct: winRatePct === null ? null : Number(winRatePct.toFixed(1)),
    breakEvenPct: Number(be.toFixed(1)),
    breakEvenWithCostsPct: Number(beCosts.toFixed(1)),
    grossExpectancyUnits: Number(grossExpectancy.toFixed(4)),
    netExpectancyUnits: Number(netExpectancy.toFixed(4)),
    netProfitUnits: Number(eq.toFixed(2)),
    maxDrawdownUnits: Number(dd.toFixed(2)),
    payout,
    costs,
    profitable: settled >= 20 && winRatePct !== null ? (winRatePct > beCosts ? true : winRatePct < beCosts ? false : null) : null,
  };
}
