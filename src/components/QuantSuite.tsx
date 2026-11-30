/**
 * QuantSuite (v4.0.0) — ماژول‌های §14 مأموریت با حفظ کامل ظاهر فعلی:
 *   B) Accuracy Center (n + بازهٔ اطمینان ولسون روی همهٔ آمارها)
 *   C) Market Intelligence (رژیم، ساختار/نقدینگی، MTF، مراحل تصمیم)
 *   E) Data Quality Center (وضعیت منبع، کهنگی، issues)
 *   F) Risk Management (drawdown، باخت متوالی، سربه‌سیر خالص، مونت‌کارلو)
 * همهٔ اعداد از موتورها/دادهٔ واقعی می‌آیند؛ در نبود نمونهٔ کافی «نمونهٔ کافی نیست»
 * نمایش داده می‌شود — هیچ عدد ساختگی در این کامپوننت وجود ندارد.
 */

import { useMemo, useState } from 'react';
import { Activity, ChevronDown, Database, FlaskConical, Layers, ShieldAlert } from 'lucide-react';
import type { DecisionOutput } from '../engine/decision';
import { REGIME_LABEL_FA } from '../engine/regime';
import { wilson95 } from '../engine/stats';
import { computeNetPerformance, breakEvenWinRate, type CostParams, type PayoutModel } from '../engine/netPerformance';
import { runMonteCarlo } from '../engine/monteCarlo';
import { computeMonitoring } from '../engine/monitoring';
import type { SignalRecord } from '../types/trading';
import { faDigits } from '../utils/fa';
import type { ServerStats } from '../services/historyApi';

interface QuantSuiteProps {
  prediction?: DecisionOutput;
  signals: SignalRecord[];
  nowMs: number;
  serverStats: ServerStats | null;
}

const PAYOUT: PayoutModel = { payoutRatio: 0.9, tieRefundRatio: 0 };
const COSTS: CostParams = { feePct: 0, spreadPct: 0.02, slippagePct: 0.01 };

type TabKey = 'intel' | 'quality' | 'risk' | 'lab';

function Chip({
  label,
  value,
  tone = 'neutral',
  sub,
}: {
  label: string;
  value: string;
  tone?: 'good' | 'bad' | 'warn' | 'neutral';
  sub?: string;
}) {
  const toneClass =
    tone === 'good'
      ? 'text-emerald-400 border-emerald-500/25 bg-emerald-500/5'
      : tone === 'bad'
      ? 'text-rose-400 border-rose-500/25 bg-rose-500/5'
      : tone === 'warn'
      ? 'text-amber-400 border-amber-500/25 bg-amber-500/5'
      : 'text-slate-200 border-[#1E293B] bg-[#090D16]';
  return (
    <div className={`rounded-xl border px-3 py-2 ${toneClass}`}>
      <div className="text-[11px] text-slate-400">{label}</div>
      <div className="mt-1 font-mono text-sm font-bold tabular-nums" dir="ltr">
        {value}
      </div>
      {sub && <div className="mt-0.5 text-[10px] text-slate-500">{sub}</div>}
    </div>
  );
}

const VERDICT_FA: Record<string, string> = { pass: 'عبور', warn: 'هشدار', fail: 'رد', skip: 'خنثی' };
const VERDICT_TONE: Record<string, 'good' | 'bad' | 'warn' | 'neutral'> = {
  pass: 'good', warn: 'warn', fail: 'bad', skip: 'neutral',
};

export function QuantSuite({ prediction, signals, nowMs, serverStats }: QuantSuiteProps) {
  const [collapsed, setCollapsed] = useState<boolean>(true);
  const [tab, setTab] = useState<TabKey>('intel');

  const settled = useMemo(
    () => signals.filter((s) => s.status === 'WIN' || s.status === 'LOSS' || s.status === 'TIE'),
    [signals]
  );
  const wins = settled.filter((s) => s.status === 'WIN').length;
  const losses = settled.filter((s) => s.status === 'LOSS').length;
  const wl = wins + losses;
  const ci = wilson95(wins, wl);
  const net = useMemo(() => computeNetPerformance(settled, PAYOUT, COSTS), [settled]);
  const monitoring = useMemo(() => computeMonitoring(signals, { recentWindow: 30 }), [signals]);
  const mc = useMemo(
    () => runMonteCarlo(settled.map((s) => s.status as 'WIN' | 'LOSS' | 'TIE'), { iterations: 1000, payoutRatio: 0.9, seed: 42 }),
    [settled]
  );

  const dq = prediction?.dataQuality;
  const regime = prediction?.regime;
  const structure = prediction?.structure;
  const mtf = prediction?.mtf;

  if (collapsed) {
    return (
      <div className="rounded-2xl border border-[#1E293B] bg-[#0B101B] px-4 py-3">
        <button
          onClick={() => setCollapsed(false)}
          className="flex w-full items-center justify-between text-slate-200"
        >
          <span className="flex items-center gap-2 text-sm font-bold">
            <Layers size={16} className="text-amber-400" />
            ماژول‌های تحلیلی Quant Oracle 4
          </span>
          <span className="flex items-center gap-3 text-[11px] text-slate-500">
            <span>برد زنده: {wl > 0 ? `${faDigits(((wins / wl) * 100).toFixed(1))}٪ (${faDigits(wins)}/${faDigits(wl)}) · CI [${faDigits(ci.low.toFixed(0))}–${faDigits(ci.high.toFixed(0))}]` : 'نمونهٔ کافی نیست'}</span>
            <ChevronDown size={16} />
          </span>
        </button>
      </div>
    );
  }

  return (
    <div className="rounded-2xl border border-[#1E293B] bg-[#0B101B]">
      <button
        onClick={() => setCollapsed(true)}
        className="flex w-full items-center justify-between border-b border-[#1E293B] px-4 py-3 text-slate-200"
      >
        <span className="flex items-center gap-2 text-sm font-bold">
          <Layers size={16} className="text-amber-400" />
          ماژول‌های تحلیلی Quant Oracle 4
        </span>
        <ChevronDown size={16} className="rotate-180" />
      </button>

      <div className="flex gap-2 px-4 pt-3">
        {(
          [
            ['intel', 'هوش بازار', <Activity key="i" size={14} />],
            ['quality', 'کیفیت داده', <Database key="d" size={14} />],
            ['risk', 'ریسک و سود خالص', <ShieldAlert key="r" size={14} />],
            ['lab', 'آزمایشگاه', <FlaskConical key="l" size={14} />],
          ] as Array<[TabKey, string, React.ReactNode]>
        ).map(([key, label, icon]) => (
          <button
            key={key}
            onClick={() => setTab(key)}
            className={`flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-bold transition-colors ${
              tab === key
                ? 'border-amber-500/40 bg-amber-500/10 text-amber-300'
                : 'border-[#1E293B] bg-[#090D16] text-slate-400'
            }`}
          >
            {icon}
            {label}
          </button>
        ))}
      </div>

      <div className="px-4 pb-4 pt-3">
        {tab === 'intel' && (
          <div className="space-y-3">
            {regime ? (
              <>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                  <Chip label="رژیم بازار" value={REGIME_LABEL_FA[regime.label]} tone="neutral" sub={regime.secondary ? `فرعی: ${REGIME_LABEL_FA[regime.secondary]}` : undefined} />
                  <Chip label="ADX (ویلدر)" value={regime.metrics.adx !== null ? faDigits(String(regime.metrics.adx)) : '—'} sub={`+DI ${faDigits(String(regime.metrics.plusDI ?? '—'))} · −DI ${faDigits(String(regime.metrics.minusDI ?? '—'))}`} />
                  <Chip label="تراز EMA20/50" value={regime.metrics.alignment === 'bull' ? 'صعودی' : regime.metrics.alignment === 'bear' ? 'نزولی' : regime.metrics.alignment === 'mixed' ? 'مخلوط' : 'نامشخص'} />
                  <Chip label="صدک عرض بولینگر" value={regime.metrics.bbWidthPct !== null ? `${faDigits(String(regime.metrics.bbWidthPct))}٪` : '—'} sub={`نسبت نوسان ${regime.metrics.volRatio !== null ? faDigits(String(regime.metrics.volRatio)) : '—'}`} />
                </div>
                <div className="rounded-xl border border-[#1E293B] bg-[#090D16] px-3 py-2 text-[11px] leading-5 text-slate-300">
                  {structure && <div>ساختار و نقدینگی: {structure.note}</div>}
                  {mtf && mtf.verdicts.length > 0 && (
                    <div className="mt-1">
                      تأیید مولتی‌تایم‌فریم ({faDigits(mtf.agree)} هم‌سو / {faDigits(mtf.disagree)} مخالف / امتیاز {faDigits(String(mtf.alignmentScore))}):
                      <ul className="mt-1 space-y-0.5 text-slate-400">
                        {mtf.verdicts.map((v) => (
                          <li key={v.tf}>· {v.note}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              </>
            ) : (
              <div className="text-xs text-slate-500">هنوز تحلیلی برای این دارایی اجرا نشده — دکمهٔ تحلیل را بزنید.</div>
            )}
            {prediction && prediction.stages.length > 0 && (
              <div>
                <div className="mb-1 text-[11px] font-bold text-slate-400">دفترچهٔ مراحل تصمیم ({faDigits(String(prediction.stages.length))} مرحله · نسخهٔ {prediction.weightsVersion})</div>
                <div className="space-y-1">
                  {prediction.stages.map((st) => (
                    <div key={st.stage} className="flex items-start justify-between gap-2 rounded-lg border border-[#1E293B] bg-[#090D16] px-3 py-1.5">
                      <span className="text-[11px] text-slate-300">
                        <span className="font-mono text-slate-500" dir="ltr">{st.stage}</span> — {st.note}
                      </span>
                      <span
                        className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] font-bold ${
                          st.verdict === 'pass' ? 'bg-emerald-500/10 text-emerald-400' : st.verdict === 'fail' ? 'bg-rose-500/10 text-rose-400' : st.verdict === 'warn' ? 'bg-amber-500/10 text-amber-400' : 'bg-slate-500/10 text-slate-400'
                        }`}
                      >
                        {VERDICT_FA[st.verdict]}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {tab === 'quality' && (
          <div className="space-y-3">
            {dq ? (
              <>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                  <Chip label="وضعیت داده" value={dq.status === 'OK' ? 'سالم' : dq.status === 'DEGRADED' ? 'تحدیدشده' : 'غیرقابل‌اتکا'} tone={dq.status === 'OK' ? 'good' : dq.status === 'DEGRADED' ? 'warn' : 'bad'} />
                  <Chip label="امتیاز کیفیت" value={`${faDigits(String(dq.qualityScore))}/100`} tone={dq.qualityScore >= 90 ? 'good' : dq.qualityScore >= 60 ? 'warn' : 'bad'} />
                  <Chip label="منبع" value={String(dq.source)} sub={`${faDigits(String(dq.candleCount))} کندل`} />
                  <Chip label="کهنگی" value={`${faDigits(String(Math.round(dq.stalenessMs / 1000)))}ث`} tone={dq.checks.freshness ? 'good' : 'bad'} />
                </div>
                {dq.issues.length > 0 ? (
                  <div className="space-y-1">
                    {dq.issues.map((it, i) => (
                      <div key={i} className={`rounded-lg border px-3 py-1.5 text-[11px] ${it.severity === 'error' ? 'border-rose-500/30 bg-rose-500/5 text-rose-300' : it.severity === 'warn' ? 'border-amber-500/30 bg-amber-500/5 text-amber-300' : 'border-[#1E293B] bg-[#090D16] text-slate-400'}`}>
                        {it.message}
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="text-[11px] text-emerald-400">هیچ ایراد کیفیتی در سری اصلی یافت نشد.</div>
                )}
              </>
            ) : (
              <div className="text-xs text-slate-500">گزارش کیفیت داده پس از اولین تحلیل ساخته می‌شود.</div>
            )}
            {prediction?.finalDirectionV4 === 'BLOCKED' && (
              <div className="rounded-lg border border-rose-500/30 bg-rose-500/5 px-3 py-2 text-[11px] text-rose-300">
                صدور سیگنال رسمی برای این دارایی اکنون متوقف است (BLOCKED) — داده یا گیت ایمنی.
              </div>
            )}
          </div>
        )}

        {tab === 'risk' && (
          <div className="space-y-3">
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              <Chip
                label="برد زنده (n + ولسون ۹۵٪)"
                value={wl > 0 ? `${faDigits(((wins / wl) * 100).toFixed(1))}٪` : '—'}
                sub={wl > 0 ? `n=${faDigits(wl)} · CI [${faDigits(ci.low.toFixed(0))}–${faDigits(ci.high.toFixed(0))}]` : 'نمونهٔ کافی نیست'}
                tone={wl >= 20 && ci.low > 50 ? 'good' : wl >= 20 && ci.high < 50 ? 'bad' : 'neutral'}
              />
              <Chip label="سربه‌سیر (payout 0.90)" value={`${faDigits((breakEvenWinRate(PAYOUT) * 100).toFixed(1))}٪`} sub={`با هزینه: ${faDigits(String(net.breakEvenWithCostsPct))}٪`} />
              <Chip label="سود خالص تجمعی" value={`${faDigits(String(net.netProfitUnits))} واحد`} tone={net.netProfitUnits > 0 ? 'good' : net.netProfitUnits < 0 ? 'bad' : 'neutral'} sub={`انتظار/معامله ${faDigits(String(net.netExpectancyUnits))}`} />
              <Chip label="حداکثر افت سرمایه" value={`${faDigits(String(net.maxDrawdownUnits))} واحد`} tone={net.maxDrawdownUnits > 10 ? 'bad' : 'neutral'} sub={`باخت متوالی: ${faDigits(String(monitoring.consecutiveLosses))}`} />
            </div>
            {mc ? (
              <div className="rounded-xl border border-[#1E293B] bg-[#090D16] px-3 py-2 text-[11px] leading-5 text-slate-300">
                <div className="font-bold text-slate-200">مونت‌کارلو ({faDigits(String(mc.iterations))} تکرار · {mc.method === 'block-bootstrap' ? 'بوت‌استرپ بلوکی' : 'بوت‌استرپ ساده'})</div>
                <div>افت سرمایه p50/p90/p95: {faDigits(String(mc.drawdown.p50))} / {faDigits(String(mc.drawdown.p90))} / {faDigits(String(mc.drawdown.p95))} واحد</div>
                <div>احتمال ≥۵ باخت متوالی: {faDigits((mc.probLossStreakAtLeast[5] * 100).toFixed(1))}٪ · احتمال سود خالص مثبت p5: {faDigits(String(mc.netProfit.p5))} واحد</div>
                <div className="mt-1 text-[10px] text-slate-500">{mc.note}</div>
              </div>
            ) : (
              <div className="text-xs text-slate-500">مونت‌کارلو به حداقل ۱۰ نتیجهٔ تسویه‌شده نیاز دارد — نمونهٔ کافی نیست.</div>
            )}
            {monitoring.alerts.length > 0 && (
              <div className="space-y-1">
                {monitoring.alerts.map((a, i) => (
                  <div key={i} className={`rounded-lg border px-3 py-1.5 text-[11px] ${a.severity === 'critical' ? 'border-rose-500/30 bg-rose-500/5 text-rose-300' : 'border-amber-500/30 bg-amber-500/5 text-amber-300'}`}>
                    {a.message} — پیشنهاد: {a.suggestedAction}
                  </div>
                ))}
              </div>
            )}
            {serverStats?.available && (
              <div className="text-[10px] text-slate-500">
                آمار سروری: {faDigits(String(serverStats.settled))} تسویه‌شده · برد {serverStats.winRate !== null ? `${faDigits(String(serverStats.winRate))}٪` : '—'}
              </div>
            )}
          </div>
        )}

        {tab === 'lab' && (
          <div className="space-y-3 text-[11px] text-slate-300">
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              <Chip label="نسخهٔ استراتژی" value={prediction?.strategyVersion ?? '—'} />
              <Chip label="موتور تصمیم" value={prediction?.decisionVersion ?? '—'} />
              <Chip label="مدل کالیبراسیون" value={prediction?.calibratedProbability ? (prediction.calibratedProbability.calibrated ? 'فعال' : 'غیرفعال') : '—'} sub={prediction?.calibratedProbability ? `CI [${faDigits(String(prediction.calibratedProbability.ciLow))}–${faDigits(String(prediction.calibratedProbability.ciHigh))}]` : 'آموزش از /api/calibration'} />
              <Chip label="زنجیرهٔ WF" value="Purged + Embargo" sub="بدون نشت آینده" />
            </div>
            <div className="rounded-xl border border-[#1E293B] bg-[#090D16] px-3 py-2 leading-5">
              Champion/Challenger: ارتقای نسخه فقط با برتری Out-of-Sample معنادار (کران پایین ولسون بالاتر و n کافی) مجاز است؛
              هیچ تغییری در پارامترهای زنده خودکار انجام نمی‌شود. بک‌تست سمت سرور با POST مدیریتی <span dir="ltr" className="font-mono">/api/backtest</span> اجرا می‌شود
              و رکوردها در <span dir="ltr" className="font-mono">backtest_runs</span> نگه‌داری می‌شوند.
            </div>
            {prediction?.calibratedProbability && (
              <div className="rounded-xl border border-[#1E293B] bg-[#090D16] px-3 py-2 leading-5">
                احتمال کالیبرهٔ سیگنال فعلی: <span className="font-bold text-amber-300">{faDigits(String(prediction.calibratedProbability.displayPct))}٪</span>
                {prediction.calibratedProbability.calibrated
                  ? ` (کالیبره · بازهٔ اطمینان ${faDigits(String(prediction.calibratedProbability.ciLow))}–${faDigits(String(prediction.calibratedProbability.ciHigh))})`
                  : ' — کالیبراسیون غیرفعال؛ این عدد احتمال واقعی نیست'}
                {prediction.calibratedProbability.note ? <div className="mt-1 text-[10px] text-slate-500">{prediction.calibratedProbability.note}</div> : null}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
