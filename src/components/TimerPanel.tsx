import { Clock3, RefreshCw, Timer, TrendingDown, TrendingUp } from 'lucide-react';
import {
  TIMEFRAMES_MS,
  TIMEFRAME_SHORT,
  elapsedPct,
  formatHMS,
  formatMS,
  remainingForTimeframe,
  secsUntilRescan,
} from '../utils/timers';
import type { TimeframeMs } from '../utils/timers';
import type { TimerDirectionVote, TimerKey, TrendSlope } from '../engine/filters';

interface TimerPanelProps {
  nowMs: number;
  sessionStartMs: number;
  scanningAll: boolean;
  rescanIntervalSec: number;
  lastRescanAt: number;
  timerVote: TimerDirectionVote | null;
  onChangeRescanInterval: (sec: number) => void;
}

/**
 * TimerPanel v2.2.0 — تک‌خطی و کم‌حجم:
 *   یک ردیف = چهار تایم‌فریم (زمان باقی‌مانده + جهتِ لحاظ‌شده در تصمیم).
 * حذف‌شده‌ها نسبت به نسخهٔ قبلی (طبق درخواست کاربر):
 *   - یادآور استراحت (تکرار همان اعلامِ صوتی)
 *   - ردیف «تا تریگر رسمی بعدی» (تکرار شمارش معکوس اصلی)
 *   - پانوشت توضیحات
 * جهت هر تایم‌فریم همان رأی موتور است — نه عدد جدا؛ تصمیم در موتور اعمال می‌شود.
 */

const TF_KEY: Record<TimeframeMs, TimerKey> = {
  60_000: '1m',
  300_000: '5m',
  900_000: '15m',
  3_600_000: '1h',
};

function DirectionGlyph({ slope }: { slope: TrendSlope }) {
  if (slope === 'up') {
    return <TrendingUp className="h-3.5 w-3.5 shrink-0 text-emerald-400" aria-label="صعودی" />;
  }
  if (slope === 'down') {
    return <TrendingDown className="h-3.5 w-3.5 shrink-0 text-rose-400" aria-label="نزولی" />;
  }
  return <span className="w-3.5 shrink-0 text-center text-[10px] leading-none text-slate-500">·</span>;
}

export function TimerPanel({
  nowMs,
  sessionStartMs,
  scanningAll,
  rescanIntervalSec,
  lastRescanAt,
  timerVote,
  onChangeRescanInterval,
}: TimerPanelProps) {
  const sessionElapsed = Math.max(0, nowMs - sessionStartMs);
  const nextRescanIn = secsUntilRescan(rescanIntervalSec, lastRescanAt, nowMs);

  const selectClass =
    'h-7 max-w-[110px] rounded-md border border-[#1E293B] bg-[#090D16] px-1.5 text-[11px] text-slate-200 outline-none transition-colors focus-visible:ring-1 focus-visible:ring-emerald-400';

  return (
    <div className="rounded-xl border border-[#1E293B] bg-[#111827]/80 p-3.5 backdrop-blur-md">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Clock3 className="h-4 w-4 text-emerald-400" />
          <span className="text-xs font-semibold text-slate-200">تایم‌فریم‌ها و جهت</span>
          <span
            dir="ltr"
            title="مدت زمان حضور در سشن"
            className="rounded-md border border-[#1E293B] bg-[#090D16]/70 px-1.5 py-0.5 font-mono text-[10px] text-slate-400 tabular-nums"
          >
            {formatHMS(sessionElapsed)}
          </span>
        </div>

        <div className="flex items-center gap-2">
          <RefreshCw
            className={`h-3.5 w-3.5 ${scanningAll ? 'animate-spin text-emerald-400' : 'text-slate-400'}`}
          />
          <select
            aria-label="بازهٔ بازاسکن دوره‌ای"
            title="بازهٔ بازاسکن دوره‌ای — در ۵۰ ثانیهٔ پایانی کندل به تعویق می‌افتد"
            value={rescanIntervalSec}
            onChange={(e) => onChangeRescanInterval(Number(e.target.value))}
            className={selectClass}
          >
            {[0, 60, 180, 300, 900].map((v) => (
              <option key={v} value={v}>
                {v === 0 ? 'اسکن: خاموش' : `اسکن: هر ${Math.round(v / 60)} د`}
              </option>
            ))}
          </select>
          <span dir="ltr" className="font-mono text-[10px] text-slate-500 tabular-nums">
            {scanningAll ? '…' : nextRescanIn !== null ? formatMS(nextRescanIn) : '—'}
          </span>
        </div>
      </div>

      {/* چهار تایم‌فریم در یک خط — زمان + جهت لحاظ‌شده در تصمیم نهایی */}
      <div className="mt-2.5 grid grid-cols-4 gap-1.5">
        {TIMEFRAMES_MS.map((tfMs) => {
          const key = TF_KEY[tfMs];
          const remSec = remainingForTimeframe(nowMs, tfMs);
          const pct = elapsedPct(nowMs, tfMs);
          const slope = timerVote?.directions[key] ?? 'unknown';
          const isPrimary = tfMs === 300_000;
          const bonus = timerVote?.bonus ?? 0;
          const voting = timerVote !== null && slope !== 'unknown' && slope !== 'flat';
          return (
            <div
              key={tfMs}
              title={`${key} — ${remSec}s مانده؛ جهت ${slope === 'up' ? 'صعودی' : slope === 'down' ? 'نزولی' : 'خنثی'}${
                voting ? ` · این جهت در امتیاز نهایی لحاظ شده (${bonus > 0 ? '+' : ''}${bonus})` : ''
              }`}
              className={`rounded-lg border px-2 py-1.5 transition-colors duration-200 ${
                voting && slope === 'up'
                  ? 'border-emerald-500/30 bg-emerald-500/5'
                  : voting && slope === 'down'
                  ? 'border-rose-500/30 bg-rose-500/5'
                  : 'border-[#1E293B] bg-[#090D16]/60'
              }`}
            >
              <div className="flex items-center justify-between gap-1">
                <span
                  className={`text-[10px] font-medium ${isPrimary ? 'text-emerald-300' : 'text-slate-400'}`}
                >
                  {TIMEFRAME_SHORT[tfMs]}
                </span>
                <DirectionGlyph slope={slope} />
              </div>
              <div
                dir="ltr"
                className={`mt-0.5 font-mono text-sm font-bold leading-none tracking-tight tabular-nums ${
                  isPrimary ? 'text-emerald-300' : 'text-slate-200'
                }`}
              >
                {formatMS(remSec)}
              </div>
              <div className="mt-1 h-0.5 w-full overflow-hidden rounded-full bg-slate-800/90">
                <div
                  style={{ width: `${pct}%` }}
                  className={`h-full rounded-full ${isPrimary ? 'bg-emerald-500' : 'bg-slate-500'}`}
                />
              </div>
            </div>
          );
        })}
      </div>

      <div className="mt-2 flex items-center gap-1.5 text-[10px] text-slate-500">
        <Timer className="h-3 w-3 shrink-0" />
        <span>جهت هر تایم‌فریم از شیب EMA50 همان بازه است و مستقیماً در امتیاز تصمیم نهایی لحاظ می‌شود.</span>
      </div>
    </div>
  );
}
