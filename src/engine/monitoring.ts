/**
 * Performance Monitoring Engine (v4.0.0) — §13 مأموریت.
 *
 * پایش زندهٔ افت دقت، سیگنال‌های خطا، کیفیت کالیبراسیون، تغییر رفتار بازار و کیفیت داده.
 * هیچ تغییر خودکاری بدون اعتبارسنجی انجام نمی‌شود — خروجی فقط هشدار + پیشنهاد است.
 */

import type { SignalRecord } from '../types/trading';
import { wilson95 } from './stats';
import { detectDrift } from './strategyLab';

export type AlertSeverity = 'info' | 'warning' | 'critical';

export interface MonitoringAlert {
  code: string;
  severity: AlertSeverity;
  message: string;
  suggestedAction: string;
  at: number;
}

export interface MonitoringReport {
  generatedAt: number;
  window: { settled: number; wins: number; losses: number; ties: number };
  winRatePct: number | null;
  ciLowPct: number;
  ciHighPct: number;
  falseSignalRatePct: number | null;
  consecutiveLosses: number;
  drift: { drifted: boolean; severity: string; note: string } | null;
  baselineWinRatePct: number | null;
  alerts: MonitoringAlert[];
  riskLimitActive: boolean;
}

export interface MonitoringOptions {
  /** اندازهٔ پنجرهٔ اخیر (پیش‌فرض ۳۰ سیگنال تسویه‌شده) */
  recentWindow?: number;
  /** حداقل نمونه برای سنجش (پیش‌فرض 20) */
  minSamples?: number;
  /** آستانهٔ هشدار برد (پیش‌فرض 45٪) */
  winRateFloorPct?: number;
  /** مبنای OOS برای مقایسهٔ رانش (٪ و n) */
  baseline?: { winRatePct: number; n: number } | null;
}

/** چند باخت متوالی اخیر (از جدید به قدیم) */
export function consecutiveLossesOf(records: SignalRecord[]): number {
  const settled = [...records]
    .filter((r) => r.status === 'WIN' || r.status === 'LOSS')
    .sort((a, b) => b.candleCloseTime - a.candleCloseTime);
  let n = 0;
  for (const r of settled) {
    if (r.status === 'LOSS') n += 1;
    else break;
  }
  return n;
}

export function computeMonitoring(records: SignalRecord[], opts: MonitoringOptions = {}): MonitoringReport {
  const recentWindow = opts.recentWindow ?? 30;
  const minSamples = opts.minSamples ?? 20;
  const floor = opts.winRateFloorPct ?? 45;
  const alerts: MonitoringAlert[] = [];
  const now = Date.now();

  const settled = [...records]
    .filter((r) => r.status === 'WIN' || r.status === 'LOSS' || r.status === 'TIE')
    .sort((a, b) => b.candleCloseTime - a.candleCloseTime);
  const recent = settled.slice(0, recentWindow);
  const wins = recent.filter((r) => r.status === 'WIN').length;
  const losses = recent.filter((r) => r.status === 'LOSS').length;
  const ties = recent.filter((r) => r.status === 'TIE').length;
  const wl = wins + losses;
  const wr = wl > 0 ? (wins / wl) * 100 : null;
  const ci = wilson95(wins, wl);

  // هشدار افت برد
  if (wl >= minSamples && wr !== null && wr < floor) {
    alerts.push({
      code: 'WIN_RATE_FLOOR',
      severity: wr < floor - 5 ? 'critical' : 'warning',
      message: `بردِ ${wl} سیگنال اخیر برابر ${wr.toFixed(1)}٪ است (زیر آستانهٔ ${floor}٪) — بازهٔ اطمینان [${ci.low.toFixed(1)}، ${ci.high.toFixed(1)}]`,
      suggestedAction: 'محدودسازی صدور پرریسک + بازبینی کالیبراسیون',
      at: now,
    });
  }

  // باخت متوالی
  const consLoss = consecutiveLossesOf(records);
  if (consLoss >= 5) {
    alerts.push({
      code: 'CONSECUTIVE_LOSSES',
      severity: consLoss >= 8 ? 'critical' : 'warning',
      message: `${consLoss} باخت متوالی ثبت شده است`,
      suggestedAction: 'ترمز اضطراری دارایی فعال است؛ بررسی شرایط بازار توصیه می‌شود',
      at: now,
    });
  }

  // رانش نسبت به مبنای OOS
  let drift: MonitoringReport['drift'] = null;
  if (opts.baseline && wl >= 15 && opts.baseline.n >= 50) {
    const d = detectDrift(opts.baseline.winRatePct, opts.baseline.n, wins, wl);
    drift = { drifted: d.drifted, severity: d.severity, note: d.note };
    if (d.drifted) {
      alerts.push({
        code: 'PERFORMANCE_DRIFT',
        severity: d.severity === 'degraded' ? 'critical' : 'warning',
        message: d.note,
        suggestedAction: 'مقایسهٔ دوبارهٔ Walk-Forward با مبنای OOS؛ هیچ تغییر خودکاری انجام نشد',
        at: now,
      });
    }
  }

  const falseSignalRatePct = wl > 0 ? (losses / wl) * 100 : null;
  const riskLimitActive = alerts.some((a) => a.severity === 'critical');

  return {
    generatedAt: now,
    window: { settled: wl, wins, losses, ties },
    winRatePct: wr === null ? null : Number(wr.toFixed(1)),
    ciLowPct: Number(ci.low.toFixed(1)),
    ciHighPct: Number(ci.high.toFixed(1)),
    falseSignalRatePct: falseSignalRatePct === null ? null : Number(falseSignalRatePct.toFixed(1)),
    consecutiveLosses: consLoss,
    drift,
    baselineWinRatePct: opts.baseline?.winRatePct ?? null,
    alerts,
    riskLimitActive,
  };
}
