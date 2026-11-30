import { Timer } from 'lucide-react';
import { faClock, faDigits } from '../utils/fa';

interface CountdownTimerProps {
  remainingSeconds: number;
  lastAutoTriggerAt: number | null;
  /** پریود سیگنال — v2.5.0: زمان‌سنج روی کندل ۵m یا ۱۵m */
  periodMs: number;
}

export function CountdownTimer({ remainingSeconds, lastAutoTriggerAt, periodMs }: CountdownTimerProps) {
  const total = Math.floor(periodMs / 1000);
  const clamped = Math.max(0, Math.min(total - 1, remainingSeconds));
  const mins = Math.floor(clamped / 60);
  const secs = clamped % 60;
  const formatted = faDigits(`${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`);

  // Progress from 0% (at full candle) to 100% (at 00:00)
  const progressPct = Math.min(100, Math.max(0, ((total - clamped) / total) * 100));
  const finalWindow = Math.min(15, Math.round(total * 0.05));
  const isFinal15 = clamped <= finalWindow;
  const triggerWindow = Math.min(45, Math.round(total * 0.15));
  const isTriggerZone = clamped <= triggerWindow && clamped > finalWindow;
  const periodFa = periodMs >= 900_000 ? '۱۵ دقیقه' : '۵ دقیقه';

  return (
    <div
      className={`rounded-xl border p-[13px] backdrop-blur-md transition-colors duration-200 ${
        isFinal15
          ? 'border-rose-500/60 bg-rose-950/20 shadow-[0_0_24px_rgba(244,63,94,0.18)]'
          : 'border-[#1E293B] bg-[#111827]/80'
      }`}
    >
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <Timer
            className={`h-4 w-4 ${
              isFinal15 ? 'animate-pulse text-rose-400' : 'text-slate-400'
            }`}
          />
          <span className="text-xs font-medium text-slate-300">زمان‌سنج اتمیک کندل {periodFa}</span>
        </div>

        <span className="text-[11px] text-slate-400">
          {isFinal15
            ? 'آماده بسته‌شدن کندل'
            : isTriggerZone
            ? 'پنجره ورود سیگنال فعال'
            : 'تریگر خودکار در ثانیهٔ ۰۵'}
        </span>
      </div>

      <div className="mt-3 flex items-baseline justify-between gap-4">
        <div
          dir="ltr"
          className={`font-mono text-4xl font-bold tracking-tight tabular-nums sm:text-[42px] ${
            isFinal15 ? 'text-rose-400' : 'text-slate-50'
          }`}
        >
          {formatted}
        </div>

        <div className="text-left text-xs text-slate-400">
          <div>دوره {periodFa} UTC</div>
          {lastAutoTriggerAt && (
            <div className="mt-0.5 text-[11px] text-slate-500 tabular-nums">
              آخرین تریگر: {faClock(lastAutoTriggerAt, true)}
            </div>
          )}
        </div>
      </div>

      {/* Progress Bar */}
      <div className="mt-3.5 h-2 w-full overflow-hidden rounded-full bg-slate-800/90">
        <div
          style={{ width: `${progressPct}%` }}
          className={`h-full rounded-full transition-all duration-300 ${
            isFinal15
              ? 'animate-pulse bg-rose-500 shadow-[0_0_14px_rgba(244,63,94,0.95)]'
              : isTriggerZone
              ? 'bg-amber-400'
              : 'bg-emerald-500'
          }`}
        />
      </div>
    </div>
  );
}
