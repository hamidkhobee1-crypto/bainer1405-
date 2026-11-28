import { useMemo, useState } from 'react';
import { Activity, ChevronDown, FlaskConical, Gauge, Newspaper, RefreshCw } from 'lucide-react';
import type { WalkForwardResult } from '../engine/walkforward';
import { newsImpactFor } from '../engine/filters';
import type { AssetConfig, SignalRecord } from '../types/trading';
import { faDigits } from '../utils/fa';
import type { CalendarEvent } from '../services/historyApi';

interface AccuracyPanelProps {
  asset: AssetConfig;
  wf: WalkForwardResult | null;
  wfRunning: boolean;
  newsEvents: CalendarEvent[] | undefined;
  nowMs: number;
  signals: SignalRecord[];
  onRun: () => void;
}

function StatChip({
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

function EquityCurve({ points }: { points: number[] }) {
  if (points.length < 2) return null;
  const w = 560;
  const h = 80;
  const min = Math.min(0, ...points);
  const max = Math.max(1, ...points);
  const stepX = w / (points.length - 1);
  const scaleY = (v: number) => h - ((v - min) / (max - min || 1)) * (h - 8) - 4;
  const path = points
    .map((p, i) => `${i === 0 ? 'M' : 'L'} ${(i * stepX).toFixed(1)} ${scaleY(p).toFixed(1)}`)
    .join(' ');
  const zeroY = scaleY(0);
  const lastVal = points[points.length - 1];
  const stroke = lastVal >= 0 ? '#34d399' : '#fb7185';
  return (
    <svg viewBox={`0 0 ${w} ${h}`} className="mt-2 w-full" role="img" aria-label="نمودار رشد تجمعی Walk-Forward">
      <line x1="0" y1={zeroY} x2={w} y2={zeroY} stroke="#1E293B" strokeDasharray="4 4" strokeWidth="1" />
      <path d={path} fill="none" stroke={stroke} strokeWidth="2" strokeLinejoin="round" />
    </svg>
  );
}

const IMPACT_FA: Record<string, string> = { high: 'مهم', medium: 'متوسط', low: 'کم' };

export function AccuracyPanel({
  asset,
  wf,
  wfRunning,
  newsEvents,
  nowMs,
  signals,
  onRun,
}: AccuracyPanelProps) {
  // پیش‌فرض جمع‌شونده — صفحه برای کاربر شلوغ نمی‌شود (v2.2.0)
  const [collapsed, setCollapsed] = useState<boolean>(true);

  const settled = signals.filter((s) => s.status === 'WIN' || s.status === 'LOSS');
  const liveWins = settled.filter((s) => s.status === 'WIN').length;
  const liveWinRate = settled.length > 0 ? (liveWins / settled.length) * 100 : null;

  const newsImpact = useMemo(() => newsImpactFor(newsEvents, nowMs), [newsEvents, nowMs]);
  const nextEvents = useMemo(() => {
    if (!newsEvents) return [];
    return newsEvents
      .filter((ev) => ev.time >= nowMs - 15 * 60_000)
      .sort((a, b) => a.time - b.time)
      .slice(0, 3);
  }, [newsEvents, nowMs]);

  const impactTone =
    newsImpact.level === 'blocked'
      ? 'text-rose-300 border-rose-500/40 bg-rose-950/25'
      : newsImpact.level === 'high-near'
      ? 'text-amber-300 border-amber-500/40 bg-amber-950/20'
      : newsImpact.level === 'medium-near'
      ? 'text-amber-300/90 border-amber-500/25 bg-amber-950/10'
      : 'text-emerald-300 border-emerald-500/25 bg-emerald-500/5';
  const impactLabel =
    newsImpact.level === 'blocked'
      ? 'توقف صدور'
      : newsImpact.level === 'high-near'
      ? 'جریمهٔ −۸ اطمینان'
      : newsImpact.level === 'medium-near'
      ? 'جریمهٔ −۴ اطمینان'
      : 'بدون تأثیر فعال';

  const calTone =
    wf === null
      ? 'neutral'
      : wf.calibrationGapPct > 10
      ? 'bad'
      : wf.calibrationGapPct > 5
      ? 'warn'
      : 'good';

  return (
    <section
      aria-label="اعتبارسنجی آماری و تأثیر اخبار"
      className="rounded-xl border border-[#1E293B] bg-[#111827]/80 backdrop-blur-md"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
        <h2 className="flex items-center gap-2 text-sm font-semibold text-slate-100">
          <Gauge className="h-4 w-4 text-emerald-400" />
          اعتبارسنجی آماری (بک‌تست Walk-Forward)
        </h2>
        <div className="flex items-center gap-2">
          {wf && !collapsed && (
            <span dir="ltr" className="font-mono text-xs text-slate-400 tabular-nums">
              {asset.label} · n={faDigits(wf.evaluated)}
            </span>
          )}
          <button
            type="button"
            onClick={onRun}
            disabled={wfRunning}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[#1E293B] bg-[#090D16] px-2.5 text-xs text-slate-200 transition-colors hover:border-emerald-500/40 hover:text-emerald-300 disabled:opacity-60"
            title="اجرا روی ۱۱۰ کندل بسته‌شدهٔ اخیر بدون نشت آینده"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${wfRunning ? 'animate-spin' : ''}`} />
            <span>{wfRunning ? 'در حال اجرا…' : 'اجرای مجدد'}</span>
          </button>
          <button
            type="button"
            onClick={() => setCollapsed((prev) => !prev)}
            aria-expanded={!collapsed}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[#1E293B] bg-[#090D16] px-2.5 text-xs text-slate-400 transition-colors hover:text-slate-200"
          >
            <ChevronDown className={`h-3.5 w-3.5 transition-transform ${collapsed ? '' : 'rotate-180'}`} />
            <span>{collapsed ? 'بازکردن' : 'جمع‌کردن'}</span>
          </button>
        </div>
      </div>

      {!collapsed && (
        <div className="space-y-3 border-t border-[#1E293B] px-4 py-4">
          {/* تأثیر اخبار روی سیگنال — فشرده، فقط حالت فعال */}
          <div className="rounded-xl border border-[#1E293B] bg-[#090D16] px-3 py-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="flex items-center gap-1.5 text-xs font-medium text-slate-200">
                <Newspaper className="h-3.5 w-3.5 text-emerald-400" />
                تأثیر اخبار و رویدادها روی سیگنال‌ها
              </span>
              <span className={`rounded-md border px-2 py-0.5 text-[11px] font-medium ${impactTone}`}>
                {impactLabel}
              </span>
            </div>
            {newsImpact.level !== 'none' && (
              <p className="mt-1.5 text-[11px] leading-relaxed text-slate-300">{newsImpact.note}</p>
            )}
            {nextEvents.length > 0 && (
              <div className="mt-2 space-y-1">
                {nextEvents.map((ev) => (
                  <div
                    key={`${ev.title}|${ev.time}`}
                    className="flex items-center justify-between gap-2 text-[11px] text-slate-400"
                  >
                    <span className="truncate">{ev.title}</span>
                    <span className="flex shrink-0 items-center gap-2">
                      <span className="font-medium text-slate-300">{ev.currency}</span>
                      <span
                        className={`rounded border px-1 py-px ${
                          ev.impact.toLowerCase() === 'high'
                            ? 'border-rose-500/40 text-rose-300'
                            : ev.impact.toLowerCase() === 'medium'
                            ? 'border-amber-500/40 text-amber-300'
                            : 'border-[#1E293B] text-slate-400'
                        }`}
                      >
                        {IMPACT_FA[ev.impact.toLowerCase()] ?? ev.impact}
                      </span>
                      <span dir="ltr" className="font-mono tabular-nums text-slate-500">
                        {faDigits(new Date(ev.time).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }))}
                      </span>
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* آمار Walk-Forward */}
          {wf === null && !wfRunning && (
            <p className="flex items-center gap-2 text-xs text-slate-400">
              <FlaskConical className="h-3.5 w-3.5 text-slate-500" />
              برای سنجش صادقانهٔ موتور روی داده‌های واقعیِ همین نماد، دکمهٔ «اجرای مجدد» را بزنید؛
              روی هر کندل فقط با داده‌های قبل از آن ارزیابی می‌شود (بدون نشت آینده).
            </p>
          )}

          {wf && (
            <>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
                <StatChip
                  label="نرخ برد Walk-Forward"
                  value={`${faDigits(wf.hitRatePct)}٪`}
                  tone={wf.hitRatePct >= 55 ? 'good' : wf.hitRatePct >= 50 ? 'warn' : 'bad'}
                  sub={`${faDigits(wf.wins)} برد / ${faDigits(wf.losses)} باخت`}
                />
                <StatChip
                  label="بازهٔ اطمینان ۹۵٪"
                  value={`${faDigits(wf.ciLowPct)}–${faDigits(wf.ciHighPct)}٪`}
                  sub="بوت‌استرپ ۱۰۰۰ نمونه"
                />
                <StatChip
                  label="میانگین اطمینان اعلامی"
                  value={`${faDigits(wf.avgConfidence)}٪`}
                  sub="خروجی موتور"
                />
                <StatChip
                  label="شکاف کالیبراسیون"
                  value={`${wf.calibrationGapPct > 0 ? '+' : ''}${faDigits(wf.calibrationGapPct)}`}
                  tone={calTone}
                  sub="مثبت = اعتماد بیشتر از واقعیت"
                />
                <StatChip
                  label="حداکثر افت سرمایه"
                  value={`${faDigits(wf.maxDrawdownUnits)} واحد`}
                  tone={wf.maxDrawdownUnits <= 6 ? 'good' : 'warn'}
                  sub="+1 برد / −1 باخت"
                />
                <StatChip
                  label="WAIT / ارزیابی"
                  value={`${faDigits(wf.waits)} / ${faDigits(wf.evaluated + wf.waits)}`}
                  sub={`پنجرهٔ ${faDigits(wf.lookback)} کندل`}
                />
              </div>

              <div className="rounded-xl border border-[#1E293B] bg-[#090D16] px-3 py-2">
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400">
                  <span className="flex items-center gap-1.5">
                    <Activity className="h-3.5 w-3.5 text-emerald-400" />
                    منحنی رشد تجمعی — CALL{' '}
                    <span dir="ltr" className="font-mono tabular-nums">
                      {wf.callTotal > 0 ? `${faDigits(Math.round((wf.callWins / wf.callTotal) * 100))}٪` : '—'}
                    </span>
                    {' · PUT '}
                    <span dir="ltr" className="font-mono tabular-nums">
                      {wf.putTotal > 0 ? `${faDigits(Math.round((wf.putWins / wf.putTotal) * 100))}٪` : '—'}
                    </span>
                  </span>
                  <span dir="ltr" className="font-mono tabular-nums">
                    streak ≤{faDigits(Math.max(wf.longestWinStreak, wf.longestLossStreak))}
                  </span>
                </div>
                <EquityCurve points={wf.equityCurve} />
              </div>

              {wf.calibrationGapPct > 8 && (
                <div className="rounded-lg border border-amber-500/30 bg-amber-500/5 px-3 py-2 text-xs text-amber-300">
                  هشدار کالیبراسیون: اطمینان اعلامی موتور به‌طور میانگین {faDigits(wf.calibrationGapPct)} واحد
                  بیشتر از نرخ برد واقعی است؛ به اعداد اعتماد نشان‌داده‌شده کمتر تکیه کنید.
                </div>
              )}
            </>
          )}

          {/* عملکرد زنده */}
          <div className="rounded-xl border border-[#1E293B] bg-[#090D16] px-3 py-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="text-slate-300">عملکرد زنده (تاریخچهٔ تسویه‌شده)</span>
              <span dir="ltr" className="font-mono tabular-nums text-slate-400">
                n={faDigits(settled.length)}
              </span>
            </div>
            {settled.length > 0 && liveWinRate !== null ? (
              <div className="mt-2">
                <StatChip
                  label="نرخ برد زنده"
                  value={`${faDigits(liveWinRate.toFixed(1))}٪`}
                  tone={liveWinRate >= 55 ? 'good' : liveWinRate >= 50 ? 'warn' : 'bad'}
                  sub={`${faDigits(liveWins)} برد / ${faDigits(settled.length - liveWins)} باخت`}
                />
              </div>
            ) : (
              <p className="mt-1 text-[11px] text-slate-500">هنوز سیگنال تسویه‌شده‌ای ثبت نشده</p>
            )}
          </div>

          <p className="text-[11px] leading-5 text-slate-500">
            یادآوری تحلیلی: Walk-Forward عملکرد گذشته را بازتولید می‌کند و تضمین آینده نیست؛ با تغییر
            رژیم بازار، نرخ برد واقعی می‌تواند از بازهٔ اطمینان خارج شود.
          </p>
        </div>
      )}
    </section>
  );
}
