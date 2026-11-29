/**
 * TvLiveChart.tsx — چارت زندهٔ TradingView با پوشش دقیق پیش‌بینی (v2.12.0)
 *
 * ریشهٔ حقیقی «چیزی روی چارت تریدینگ‌ویو نیست»: ویجت embed داخل iframe بسته
 * رندر می‌شود و مقیاس قیمت را لو نمی‌دهد؛ بنابراین هیچ اورلی روی کندل‌های آن
 * قابل‌ترسیم نیست (v2.11.0 مسیر تقریبی می‌کشید که به لبهٔ پایین می‌چسبید).
 * راه‌حل حرفه‌ای: موتور رسم رسمی متن‌باز خود TradingView (lightweight-charts)
 * که مختصات قیمت/زمان را مستقیم می‌دهد — همان کندل‌های واقعی فید زنده، همان
 * تم تیره، با اورلی قیمت‌دقیق مطابق مرجع کاربر:
 *   · نشان «CALL 83% → هدف · 01:25» سنجاق‌شده روی چارت
 *   · بادبزن پروژکشن از آخرین کندل تا باند کندل شبح
 *   · مسیر نقطه‌های درخشان تا هدف
 *   · خطوط قیمت ورود/هدف با تگ محور سمت راست
 *
 * صداقت (خط قرمز): جهت و اطمینان فقط از خروجی رسمی موتور می‌آید؛ در WAIT
 * مخروط خنثی/متقارن است، خط هدف رسم نمی‌شود و نشان با رنگ کهربایی می‌گوید
 * «سیگنال صادر نشد». هیچ سیگنالی ساختگی ترسیم نمی‌شود.
 */
import { useEffect, useMemo, useRef } from 'react';
import {
  createChart,
  ColorType,
  CrosshairMode,
  LineStyle,
  type CandlestickData,
  type IChartApi,
  type IPriceLine,
  type ISeriesApi,
  type UTCTimestamp,
  type AutoscaleInfoProvider,
} from 'lightweight-charts';
import { BarChart3 } from 'lucide-react';
import { AssetConfig, Candle, QuantPrediction } from '../types/trading';
import { computeProjection, type ProjectionResult } from '../utils/projection';
import { describeWaitFactor } from '../utils/waitReason';

interface TvLiveChartProps {
  asset: AssetConfig;
  candles: Candle[];
  liveCandle?: Candle;
  prediction: QuantPrediction | null;
  remainingSeconds: number;
  /** پریود رسمی سیگنال (۵m یا ۱۵m) — پیشرفت حلقهٔ لنگر با همین محاسبه می‌شود */
  periodMs: number;
  /** سوییچ «پوشش پیش‌بینی» کاربر */
  showOverlay: boolean;
}

/** حداکثر کندل رندرشده — خوانایی مطابق مرجع (~۶۰ بار قابل‌مشاهده) */
const MAX_BARS = 110;
const RIGHT_OFFSET_BARS = 9;

function toBar(c: Candle): CandlestickData<UTCTimestamp> {
  return {
    time: Math.floor(c.time / 1000) as UTCTimestamp,
    open: c.open,
    high: c.high,
    low: c.low,
    close: c.close,
  };
}

function quadPoint(
  p0: { x: number; y: number },
  cp: { x: number; y: number },
  p1: { x: number; y: number },
  t: number
): { x: number; y: number } {
  const inv = 1 - t;
  return {
    x: inv * inv * p0.x + 2 * inv * t * cp.x + t * t * p1.x,
    y: inv * inv * p0.y + 2 * inv * t * cp.y + t * t * p1.y,
  };
}

export function TvLiveChart({
  asset,
  candles,
  liveCandle,
  prediction,
  remainingSeconds,
  periodMs,
  showOverlay,
}: TvLiveChartProps) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const seriesRef = useRef<ISeriesApi<'Candlestick'> | null>(null);
  const entryLineRef = useRef<IPriceLine | null>(null);
  const targetLineRef = useRef<IPriceLine | null>(null);
  const atRealtimeEdgeRef = useRef<boolean>(true);
  const barCountRef = useRef<number>(0);
  const projZoneRef = useRef<{ min: number; max: number } | null>(null);
  const visibleRef = useRef<Candle[]>([]);

  // اورلی با ref خوانده می‌شود تا RAF با هر تیک زنده از نو ساخته نشود
  const projRef = useRef<ProjectionResult | null>(null);
  const overlayOnRef = useRef<boolean>(false);
  const remainingRef = useRef<number>(remainingSeconds);
  const wakeLoopRef = useRef<(() => void) | null>(null);
  const masterAlphaRef = useRef<number>(0);
  const signatureRef = useRef<string>('');

  // ادغام کندل زنده — همان قرارداد TradingViewChart (v2.3.0)
  const mergedCandles = useMemo(() => {
    if (candles.length === 0) return [];
    if (!liveCandle) return candles;
    const copy = candles.slice();
    const last = copy[copy.length - 1];
    if (liveCandle.time === last.time) {
      copy[copy.length - 1] = liveCandle;
    } else if (liveCandle.time > last.time) {
      copy.push(liveCandle);
    }
    return copy;
  }, [candles, liveCandle]);

  const visibleCandles = useMemo(() => mergedCandles.slice(-MAX_BARS), [mergedCandles]);

  // امضای داده — فقط تغییر کندل/دارایی setData می‌زند؛ تیک زنده مسیر update می‌رود
  const dataSig = useMemo(() => {
    if (visibleCandles.length === 0) return '';
    return `${asset.id}|${visibleCandles.length}|${visibleCandles[0].time}|${
      visibleCandles[visibleCandles.length - 1].time
    }`;
  }, [asset.id, visibleCandles]);

  const projection = useMemo(
    () => (prediction ? computeProjection(asset, mergedCandles, prediction) : null),
    [prediction, mergedCandles, asset]
  );

  const overlayOn = showOverlay && prediction != null;

  useEffect(() => {
    projRef.current = projection;
  }, [projection]);

  useEffect(() => {
    visibleRef.current = visibleCandles;
  }, [visibleCandles]);

  // ناحیهٔ پروژکشن برای autoscale — تا مخروط و باند شبح هرگز از قاب بیرون نزند
  useEffect(() => {
    projZoneRef.current =
      projection && overlayOn
        ? { min: projection.zoneBottom, max: projection.zoneTop }
        : null;
  }, [projection, overlayOn]);

  useEffect(() => {
    overlayOnRef.current = overlayOn;
    if (overlayOn && wakeLoopRef.current) wakeLoopRef.current();
    if (!overlayOn) signatureRef.current = '';
  }, [overlayOn]);

  useEffect(() => {
    remainingRef.current = remainingSeconds;
  }, [remainingSeconds]);

  // ── ساخت چارت ────────────────────────────────────────────────────────────
  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;

    const chart = createChart(host, {
      autoSize: true,
      layout: {
        background: { type: ColorType.Solid, color: '#090D16' },
        textColor: '#94a3b8',
        fontSize: 11,
        fontFamily: "Vazirmatn, 'JetBrains Mono', sans-serif",
      },
      grid: {
        vertLines: { color: 'rgba(30, 41, 59, 0.55)' },
        horzLines: { color: 'rgba(30, 41, 59, 0.55)' },
      },
      crosshair: { mode: CrosshairMode.Normal },
      rightPriceScale: {
        borderColor: '#1E293B',
        scaleMargins: { top: 0.16, bottom: 0.14 },
      },
      timeScale: {
        borderColor: '#1E293B',
        timeVisible: true,
        secondsVisible: false,
        rightOffset: RIGHT_OFFSET_BARS,
        barSpacing: 7,
      },
      localization: {
        priceFormatter: (p: number) => p.toFixed(asset.decimals),
      },
    });

    // autoscale شامل ناحیهٔ پروژکشن — تا مخروط و باند شبح هرگز از قاب بیرون نزند
    const autoscaleProvider: AutoscaleInfoProvider = (base) => {
      const res = base();
      const zone = projZoneRef.current;
      if (!zone) return res;
      const baseMin = res?.priceRange?.minValue ?? zone.min;
      const baseMax = res?.priceRange?.maxValue ?? zone.max;
      return {
        priceRange: {
          minValue: Math.min(baseMin, zone.min),
          maxValue: Math.max(baseMax, zone.max),
        },
      };
    };

    const series = chart.addCandlestickSeries({
      upColor: '#10b981',
      downColor: '#f43f5e',
      borderUpColor: '#10b981',
      borderDownColor: '#f43f5e',
      wickUpColor: '#10b981',
      wickDownColor: '#f43f5e',
      lastValueVisible: true,
      priceLineVisible: true,
      autoscaleInfoProvider: autoscaleProvider,
    });

    chartRef.current = chart;
    seriesRef.current = series;

    const ts = chart.timeScale();
    const onRange = (range: { from: number; to: number } | null) => {
      if (!range) return;
      atRealtimeEdgeRef.current = range.to >= barCountRef.current - 2.5;
    };
    ts.subscribeVisibleLogicalRangeChange(onRange);

    return () => {
      ts.unsubscribeVisibleLogicalRangeChange(onRange);
      entryLineRef.current = null;
      targetLineRef.current = null;
      chartRef.current = null;
      seriesRef.current = null;
      chart.remove();
    };
  }, [asset.id, asset.decimals]);

  // ── دادهٔ کندل‌ها ────────────────────────────────────────────────────────
  const lastSigRef = useRef<string>('');
  useEffect(() => {
    const series = seriesRef.current;
    if (!series || visibleCandles.length === 0) return;

    const bars = visibleCandles.map(toBar);
    barCountRef.current = bars.length;

    const firstApply = lastSigRef.current.split('|')[0] !== asset.id;
    series.setData(bars);
    if (visibleCandles[visibleCandles.length - 1]) {
      series.update(toBar(visibleCandles[visibleCandles.length - 1]));
    }
    if (firstApply) {
      const from = Math.max(0, bars.length - 62);
      chartRef.current
        ?.timeScale()
        .setVisibleLogicalRange({ from, to: bars.length - 1 + RIGHT_OFFSET_BARS });
    } else if (atRealtimeEdgeRef.current) {
      chartRef.current?.timeScale().scrollToRealTime();
    }
    lastSigRef.current = dataSig;
    // dataSig تنها سیگنال تغییر واقعی داده است (کندل جدید/دارایی/تایم‌فریم)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dataSig, asset.id]);

  // ── خطوط قیمت ورود/هدف (با تگ محور راست) ─────────────────────────────────
  useEffect(() => {
    const series = seriesRef.current;
    if (!series) return;

    if (entryLineRef.current) {
      series.removePriceLine(entryLineRef.current);
      entryLineRef.current = null;
    }
    if (targetLineRef.current) {
      series.removePriceLine(targetLineRef.current);
      targetLineRef.current = null;
    }

    if (!projection || !overlayOn || projection.direction === 'WAIT') return;

    const dirColor = projection.direction === 'CALL' ? '#10b981' : '#f43f5e';
    entryLineRef.current = series.createPriceLine({
      price: projection.open,
      color: '#94a3b8',
      lineWidth: 1,
      lineStyle: LineStyle.Dashed,
      axisLabelVisible: true,
      title: 'ورود',
    });
    targetLineRef.current = series.createPriceLine({
      price: projection.targetClose,
      color: dirColor,
      lineWidth: 1,
      lineStyle: LineStyle.Dashed,
      axisLabelVisible: true,
      title: 'هدف',
    });
  }, [projection, overlayOn]);

  // ── کانواس اورلی: بادبزن + مسیر نقطه‌درخشان + کندل شبح + باند ────────────
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d', { alpha: true });
    if (!ctx) return;

    const periodSecs = Math.max(60, periodMs / 1000);
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    let rafId = 0;
    let isRunning = false;
    let width = 0;
    let height = 0;
    let lastTs = performance.now();

    const updateSize = () => {
      const rect = canvas.getBoundingClientRect();
      width = rect.width;
      height = rect.height;
      const dpr = Math.min(window.devicePixelRatio || 1, 3);
      canvas.width = Math.max(1, Math.floor(width * dpr));
      canvas.height = Math.max(1, Math.floor(height * dpr));
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    const resizeObserver = new ResizeObserver(updateSize);
    resizeObserver.observe(canvas);
    updateSize();

    const drawFrame = (timestamp: number) => {
      if (document.hidden && !reducedMotion) {
        lastTs = timestamp;
        rafId = requestAnimationFrame(drawFrame);
        return;
      }
      const dt = Math.min(0.05, Math.max(0.001, (timestamp - lastTs) / 1000));
      lastTs = timestamp;

      const targetAlpha = overlayOnRef.current ? 1 : 0;
      if (reducedMotion) {
        masterAlphaRef.current = targetAlpha;
      } else {
        const fadeRate = overlayOnRef.current ? 4.4 : 5.4;
        masterAlphaRef.current +=
          (targetAlpha - masterAlphaRef.current) * Math.min(1, dt * fadeRate);
        if (Math.abs(targetAlpha - masterAlphaRef.current) < 0.004) {
          masterAlphaRef.current = targetAlpha;
        }
      }

      ctx.clearRect(0, 0, width, height);
      const masterAlpha = masterAlphaRef.current;
      if (masterAlpha <= 0.004 && !overlayOnRef.current) {
        isRunning = false;
        return;
      }

      const proj = projRef.current;
      const chart = chartRef.current;
      const series = seriesRef.current;
      const live = visibleRef.current;
      if (!proj || !chart || !series || live.length < 2) {
        if (!reducedMotion) rafId = requestAnimationFrame(drawFrame);
        else isRunning = false;
        return;
      }

      // مختصات دقیق از موتور چارت — نه تخمین، نه mapping تقریبی
      const lastBar = live[live.length - 1];
      const ts = chart.timeScale();
      const xLast = ts.timeToCoordinate(Math.floor(lastBar.time / 1000) as UTCTimestamp);
      const barSpacing = ts.options().barSpacing;
      const yEntry = series.priceToCoordinate(proj.open);
      const yTarget = series.priceToCoordinate(proj.targetClose);
      const yHigh = series.priceToCoordinate(proj.projHigh);
      const yLow = series.priceToCoordinate(proj.projLow);
      const yZoneTop = series.priceToCoordinate(proj.zoneTop);
      const yZoneBot = series.priceToCoordinate(proj.zoneBottom);

      if (
        xLast == null ||
        !barSpacing ||
        yEntry == null ||
        yTarget == null ||
        yHigh == null ||
        yLow == null ||
        yZoneTop == null ||
        yZoneBot == null
      ) {
        if (!reducedMotion) rafId = requestAnimationFrame(drawFrame);
        else isRunning = false;
        return;
      }

      const colors =
        proj.direction === 'CALL'
          ? { main: '16, 185, 129', core: '167, 243, 208' }
          : proj.direction === 'PUT'
          ? { main: '244, 63, 94', core: '254, 205, 211' }
          : { main: '245, 158, 11', core: '253, 230, 138' };

      const remSecs = Math.max(0, Math.min(periodSecs - 1, remainingRef.current));
      const elapsedRatio = Math.min(1, Math.max(0, (periodSecs - remSecs) / periodSecs));
      const isFinal15 = remSecs <= 15;
      const tSec = reducedMotion ? 0 : timestamp / 1000;
      const breathWave = reducedMotion
        ? 0.88
        : 0.65 + 0.35 * (0.5 + 0.5 * Math.sin(tSec * (isFinal15 ? 4.4 : 2.4)));

      const xGhost = xLast + barSpacing * 1.35;
      const bandW = barSpacing * 2.1;
      const bandL = xGhost - bandW / 2;
      const bandR = xGhost + bandW / 2;

      ctx.save();
      ctx.globalAlpha = masterAlpha;

      // ۱) بادبزن پروژکشن — از لنگر ورود تا باند شبح، مطابق مرجع کاربر
      const coneGrad = ctx.createLinearGradient(xLast, 0, xGhost, 0);
      coneGrad.addColorStop(0, `rgba(${colors.main}, 0.02)`);
      coneGrad.addColorStop(0.55, `rgba(${colors.main}, 0.09)`);
      coneGrad.addColorStop(1, `rgba(${colors.main}, 0.16)`);
      ctx.beginPath();
      ctx.moveTo(xLast, yEntry);
      ctx.lineTo(xGhost, yHigh);
      ctx.lineTo(xGhost, yLow);
      ctx.closePath();
      ctx.fillStyle = coneGrad;
      ctx.fill();

      // ۲) باند عمودی کندل شبح (ناحیهٔ هدفِ زمانی)
      ctx.beginPath();
      ctx.rect(bandL, yZoneTop - 6, bandW, yZoneBot - yZoneTop + 12);
      ctx.fillStyle = `rgba(${colors.main}, 0.05)`;
      ctx.fill();
      ctx.setLineDash([3, 4]);
      ctx.lineWidth = 1;
      ctx.strokeStyle = `rgba(${colors.main}, 0.35)`;
      ctx.stroke();
      ctx.setLineDash([]);
      // لبهٔ پیشرو باند — خط عمودی درخشان
      ctx.beginPath();
      ctx.moveTo(bandR, yZoneTop - 6);
      ctx.lineTo(bandR, yZoneBot + 6);
      ctx.strokeStyle = `rgba(${colors.core}, ${0.5 * breathWave})`;
      ctx.lineWidth = 1.3;
      ctx.stroke();

      // ۳) مسیر نقطه‌درخشان ورود → هدف
      const p0 = { x: xLast, y: yEntry };
      const cp = { x: xLast + (xGhost - xLast) * 0.52, y: yEntry + (yTarget - yEntry) * 0.3 };
      const p1 = { x: xGhost, y: yTarget };
      ctx.beginPath();
      ctx.moveTo(p0.x, p0.y);
      ctx.quadraticCurveTo(cp.x, cp.y, p1.x, p1.y);
      ctx.setLineDash([4, 5]);
      ctx.lineDashOffset = reducedMotion ? 0 : -tSec * 18;
      ctx.lineWidth = 1.3;
      ctx.strokeStyle = `rgba(${colors.main}, ${0.7 * breathWave})`;
      ctx.shadowColor = `rgba(${colors.main}, 0.55)`;
      ctx.shadowBlur = 6;
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.shadowBlur = 0;

      // نقطه‌های درخشان روی مسیر (دقیقاً مانند مرجع)
      const dotUs = [0.16, 0.32, 0.48, 0.64, 0.8, 0.94];
      for (let i = 0; i < dotUs.length; i++) {
        const pt = quadPoint(p0, cp, p1, dotUs[i]);
        const pulse = reducedMotion
          ? 1
          : 0.75 + 0.25 * (0.5 + 0.5 * Math.sin(tSec * 3 - i * 0.7));
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, 2.6 * pulse, 0, Math.PI * 2);
        ctx.fillStyle = `rgba(${colors.core}, 0.95)`;
        ctx.shadowColor = `rgba(${colors.main}, 0.9)`;
        ctx.shadowBlur = 9;
        ctx.fill();
      }
      ctx.shadowBlur = 0;

      // ۴) کندل شبح: فتیلهٔ پروژکشن + بدنهٔ ورود→هدف
      const bodyW = Math.max(4, barSpacing * 0.62);
      ctx.beginPath();
      ctx.moveTo(xGhost, yHigh);
      ctx.lineTo(xGhost, yLow);
      ctx.strokeStyle = `rgba(${colors.main}, ${0.85 * breathWave})`;
      ctx.lineWidth = 1.4;
      ctx.stroke();
      const bodyTop = Math.min(yEntry, yTarget);
      const bodyH = Math.max(2.5, Math.abs(yTarget - yEntry));
      ctx.beginPath();
      ctx.roundRect(xGhost - bodyW / 2, bodyTop, bodyW, bodyH, 2);
      ctx.fillStyle = `rgba(${colors.main}, ${0.32 * breathWave})`;
      ctx.fill();
      ctx.strokeStyle = `rgba(${colors.core}, ${0.92 * breathWave})`;
      ctx.lineWidth = 1.1;
      ctx.stroke();

      // ۵) حلقهٔ پیشرفت دور لنگر ورود
      ctx.beginPath();
      ctx.arc(p0.x, p0.y, 6.5, 0, Math.PI * 2);
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.25)';
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(p0.x, p0.y, 6.5, -Math.PI / 2, -Math.PI / 2 + elapsedRatio * Math.PI * 2);
      ctx.strokeStyle = isFinal15
        ? 'rgba(244, 63, 94, 0.95)'
        : `rgba(${colors.core}, ${0.9 * breathWave})`;
      ctx.lineWidth = 2.2;
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(p0.x, p0.y, 1.9, 0, Math.PI * 2);
      ctx.fillStyle = `rgba(${colors.core}, 0.98)`;
      ctx.fill();

      ctx.restore();

      if (!reducedMotion) {
        rafId = requestAnimationFrame(drawFrame);
      } else {
        isRunning = false;
      }
    };

    const startLoop = () => {
      if (isRunning) return;
      isRunning = true;
      lastTs = performance.now();
      rafId = requestAnimationFrame(drawFrame);
    };

    wakeLoopRef.current = startLoop;
    startLoop();

    return () => {
      wakeLoopRef.current = null;
      isRunning = false;
      cancelAnimationFrame(rafId);
      resizeObserver.disconnect();
      ctx.clearRect(0, 0, width, height);
    };
  }, [overlayOn, periodMs, asset.id]);

  // ── نشان سنجاق‌شده روی چارت (مطابق مرجع: CALL 83% → 0.264 · 01:25) ────────
  const clock = `${String(Math.floor(remainingSeconds / 60)).padStart(2, '0')}:${String(
    remainingSeconds % 60
  ).padStart(2, '0')}`;
  const isFinal15 = remainingSeconds <= 15;
  const activeSignal =
    overlayOn && projection && projection.direction !== 'WAIT' ? projection : null;
  const waitSignal =
    overlayOn && projection && projection.direction === 'WAIT' && prediction
      ? describeWaitFactor(prediction)
      : null;

  if (visibleCandles.length === 0) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-2 p-6 text-center text-xs text-slate-400">
        <BarChart3 className="h-7 w-7 text-slate-500" />
        <p>در حال دریافت کندل‌های زنده…</p>
      </div>
    );
  }

  return (
    <div className="relative h-full w-full bg-[#090D16]">
      <div ref={hostRef} className="h-full w-full" />
      <canvas
        ref={canvasRef}
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 z-20 h-full w-full"
      />

      {(activeSignal || waitSignal) && (
        <div className="pointer-events-none absolute right-3 top-3 z-30 flex flex-col items-end gap-1.5">
          {activeSignal && (
            <>
              <div
                dir="ltr"
                className={`flex items-center gap-2 rounded-lg border px-2.5 py-1.5 font-mono text-[13px] font-bold shadow-lg backdrop-blur-md ${
                  activeSignal.direction === 'CALL'
                    ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
                    : 'border-rose-500/40 bg-rose-500/15 text-rose-300'
                }`}
              >
                <BarChart3 className="h-4 w-4" />
                <span>
                  {activeSignal.direction} {activeSignal.confidence}%
                </span>
                <span className="opacity-90">→ {activeSignal.targetPriceLabel}</span>
                <span
                  className={`rounded bg-black/40 px-1.5 py-0.5 tabular-nums ${
                    isFinal15 ? 'text-rose-300' : 'text-slate-200'
                  }`}
                >
                  {clock}
                </span>
              </div>
              <div
                dir="ltr"
                className="rounded-md border border-[#1E293B]/80 bg-[#090D16]/85 px-2 py-0.5 font-mono text-[10px] tabular-nums text-slate-400 backdrop-blur-md"
              >
                {activeSignal.atrLabel}
              </div>
            </>
          )}
          {waitSignal && prediction && (
            <div className="flex max-w-[85%] items-center gap-2 rounded-lg border border-amber-500/40 bg-amber-500/12 px-2.5 py-1.5 text-[11px] font-bold text-amber-300 shadow-lg backdrop-blur-md">
              <BarChart3 className="h-3.5 w-3.5 shrink-0" />
              <span>WAIT — سیگنال صادر نشد · {waitSignal.short}</span>
              <span
                dir="ltr"
                className={`rounded bg-black/40 px-1.5 py-0.5 font-mono tabular-nums ${
                  isFinal15 ? 'text-rose-300' : 'text-slate-200'
                }`}
              >
                {clock}
              </span>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
