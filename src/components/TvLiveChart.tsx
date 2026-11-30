/**
 * TvLiveChart.tsx — چارت زندهٔ TradingView با پوشش دقیق پیش‌بینی (v2.14.0)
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
 * v2.13.0 — دو اصلاح ریشه‌ای:
 *  ۱) حلقهٔ رسم «نامیرا» شد: در تب‌های دیرینه اگر حتی یک فریم مختصات null
 *     برمی‌گشت (لحظهٔ تعویض کندل/دارایی، تعویض سشن، reduced-motion)، حلقهٔ RAF
 *     برای همیشه می‌مرد و کاربر عملاً «هیچ‌چیز روی چارت» می‌دید. اکنون هر
 *     شکست → retry کم‌بسامد + watchdog هر ۲.۵s + بیدارسازی روی تغییر
 *     پروژکسیون/visibility — پوشش دیگر به هیچ شرایطی نمی‌میرد.
 *  ۲) پروژکسیون WAIT صادق ولی «پیدا» شد: مخروط متقارن پهن‌تر و پررنگ‌تر،
 *     کندل شبحِ خالیِ خط‌چین (بدنه = جعبهٔ عدم‌قطعیت، بدون هیچ جهت)، خط میانی
 *     خط‌چین «بدون جهت»، و پنل دومِ نشان روی چارت با عامل WAIT و اعداد دقیق.
 *
 * v2.14.0 — «دقیقاً مثل چارت دوم»: همان المان‌های QuantPredictionChart روی
 *  موتور رسم lightweight-charts:
 *   · باند بولینگر BB (20, 2.2) روی خود چارت (ریاضیات مشترک utils/bollinger.ts)
 *   · نوار اطلاعات بالا-چپ: نماد · تایم‌فریم | BB (20, 2.2) · Target
 *   · جداکنندهٔ نقطه‌چین «بازار واقعی | پروژکشن فرضی»
 *   · خط اتصال نقطه‌چین از کندل شبح تا نشان پیش‌بینی
 *   · متن «کندل بعدی (+۵m) · فرضی» زیر ناحیهٔ هدف — همان متن چارت دوم
 *   · تیک زندهٔ کندل آخر + آخرین نقطهٔ BB بین بسته‌شدن کندل‌ها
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
  type LineData,
  type UTCTimestamp,
  type AutoscaleInfoProvider,
} from 'lightweight-charts';
import { BarChart3, Crosshair, Layers, Target } from 'lucide-react';
import { AssetConfig, Candle, QuantPrediction } from '../types/trading';
import { computeProjection, type ProjectionResult } from '../utils/projection';
import { computeBollingerSeries, type BollingerPoint } from '../utils/bollinger';
import { describeWaitFactor } from '../utils/waitReason';
import { faDigits } from '../utils/fa';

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
  /** v2.14.0 — برچسب تایم‌فریم در نوار اطلاعات چارت (مطابق چارت دوم) */
  tfLabel?: string;
}

/** حداکثر کندل رندرشده — خوانایی مطابق مرجع (~۶۰ بار قابل‌مشاهده) */
const MAX_BARS = 110;
const RIGHT_OFFSET_BARS = 9;
/** فاصلهٔ کندل شبح از آخرین کندل (بر حسب بار) — v2.13.0: پهن‌تر تا بادبزن نفس بکشد */
const GHOST_OFFSET_BARS = 2.6;
const GHOST_BAND_BARS = 2.2;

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
  tfLabel = '۵m',
}: TvLiveChartProps) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const seriesRef = useRef<ISeriesApi<'Candlestick'> | null>(null);
  const entryLineRef = useRef<IPriceLine | null>(null);
  const targetLineRef = useRef<IPriceLine | null>(null);
  const bbUpperRef = useRef<ISeriesApi<'Line'> | null>(null);
  const bbBasisRef = useRef<ISeriesApi<'Line'> | null>(null);
  const bbLowerRef = useRef<ISeriesApi<'Line'> | null>(null);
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

  // v2.13.0 — امضای پروژکسیون: هر تغییر جهت/اعداد → بیدارسازی حلقهٔ رسم
  const projectionSig = projection
    ? `${projection.direction}|${projection.open}|${projection.targetClose}`
    : '';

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

  // v2.13.0 — تغییر پروژکسیون (WAIT→CALL→WAIT، اعداد جدید) → حلقه بیدار می‌شود
  useEffect(() => {
    if (projectionSig && overlayOn && wakeLoopRef.current) wakeLoopRef.current();
  }, [projectionSig, overlayOn]);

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

    // v2.14.0 — باند بولینگر BB (20, 2.2) مطابق «چارت دوم»: باند بالا/پایین
    // آبی + مبنای خط‌چین، با همان ریاضیات مشترک (utils/bollinger.ts)
    const bbQuiet = {
      lastValueVisible: false,
      priceLineVisible: false,
      crosshairMarkerVisible: false,
    } as const;
    bbBasisRef.current = chart.addLineSeries({
      color: 'rgba(59, 130, 246, 0.45)',
      lineWidth: 1,
      lineStyle: LineStyle.Dashed,
      ...bbQuiet,
    });
    bbUpperRef.current = chart.addLineSeries({
      color: 'rgba(59, 130, 246, 0.72)',
      lineWidth: 1,
      ...bbQuiet,
    });
    bbLowerRef.current = chart.addLineSeries({
      color: 'rgba(59, 130, 246, 0.72)',
      lineWidth: 1,
      ...bbQuiet,
    });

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
      bbUpperRef.current = null;
      bbBasisRef.current = null;
      bbLowerRef.current = null;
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

  // ── باند بولینگر BB (20, 2.2) — همان المان چارت دوم (v2.14.0) ─────────
  useEffect(() => {
    const u = bbUpperRef.current;
    const basis = bbBasisRef.current;
    const lo = bbLowerRef.current;
    if (!u || !basis || !lo || mergedCandles.length < 2) return;

    const bbAll = computeBollingerSeries(mergedCandles, 20, 2.2);
    const bbVis = bbAll.slice(-MAX_BARS);
    const toLine = (pick: (p: BollingerPoint) => number): LineData<UTCTimestamp>[] =>
      bbVis.map((pt, i) => ({
        time: Math.floor(visibleCandles[i].time / 1000) as UTCTimestamp,
        value: pick(pt),
      }));

    u.setData(toLine((p) => p.upper));
    basis.setData(toLine((p) => p.basis));
    lo.setData(toLine((p) => p.lower));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dataSig, asset.id]);

  // تیک زندهٔ بین‌کنندلی: کندل آخر + آخرین نقطهٔ BB بدون setData کامل (v2.14.0)
  useEffect(() => {
    if (!liveCandle || mergedCandles.length === 0) return;
    const series = seriesRef.current;
    if (!series) return;
    const last = mergedCandles[mergedCandles.length - 1];
    series.update(toBar(last));

    const u = bbUpperRef.current;
    const basis = bbBasisRef.current;
    const lo = bbLowerRef.current;
    if (u && basis && lo && mergedCandles.length >= 2) {
      const win = mergedCandles.slice(-20);
      const mean = win.reduce((acc, cx) => acc + cx.close, 0) / win.length;
      const std = Math.sqrt(
        win.reduce((acc, cx) => acc + Math.pow(cx.close - mean, 2), 0) / win.length
      );
      const t = Math.floor(last.time / 1000) as UTCTimestamp;
      u.update({ time: t, value: mean + 2.2 * std });
      basis.update({ time: t, value: mean });
      lo.update({ time: t, value: mean - 2.2 * std });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [liveCandle]);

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
    let retryTimer: number | null = null;
    let width = 0;
    let height = 0;
    let lastTs = performance.now();

    // v2.13.0 — هر شکست گذرا (مختصات null، تعویض کندل/دارایی، سشن) فقط
    // حلقه را کم‌بسامد دوباره روشن می‌کند؛ دیگر هیچ‌وقت برای همیشه نمی‌میرد
    const scheduleRetry = () => {
      if (retryTimer !== null) return;
      retryTimer = window.setTimeout(() => {
        retryTimer = null;
        if (overlayOnRef.current) startLoop();
      }, 320);
    };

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
        isRunning = false;
        scheduleRetry();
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
        isRunning = false;
        scheduleRetry();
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

      const xGhost = xLast + barSpacing * GHOST_OFFSET_BARS;
      const bandW = barSpacing * GHOST_BAND_BARS;
      const bandL = xGhost - bandW / 2;
      const bandR = xGhost + bandW / 2;

      ctx.save();
      ctx.globalAlpha = masterAlpha;

      // ۱) بادبزن پروژکشن — از لنگر ورود تا باند شبح، مطابق مرجع کاربر
      const coneGrad = ctx.createLinearGradient(xLast, 0, xGhost, 0);
      coneGrad.addColorStop(0, `rgba(${colors.main}, 0.05)`);
      coneGrad.addColorStop(0.55, `rgba(${colors.main}, 0.12)`);
      coneGrad.addColorStop(1, `rgba(${colors.main}, 0.22)`);
      ctx.beginPath();
      ctx.moveTo(xLast, yEntry);
      ctx.lineTo(xGhost, yHigh);
      ctx.lineTo(xGhost, yLow);
      ctx.closePath();
      ctx.fillStyle = coneGrad;
      ctx.fill();

      // ۱-ب) WAIT — خط میانی خط‌چین: مسیر بی‌جهت، قرینهٔ کامل بالا/پایین
      if (proj.direction === 'WAIT') {
        ctx.beginPath();
        ctx.moveTo(xLast, yEntry);
        ctx.lineTo(bandR, yEntry);
        ctx.setLineDash([5, 5]);
        ctx.lineWidth = 1;
        ctx.strokeStyle = `rgba(${colors.main}, ${0.55 * breathWave})`;
        ctx.stroke();
        ctx.setLineDash([]);
      }

      // ۱-ت v2.14.0 — جداکنندهٔ نقطه‌چین «بازار واقعی | پروژکشن فرضی» (چارت دوم)
      const xDiv = xLast + barSpacing * 0.9;
      ctx.beginPath();
      ctx.moveTo(xDiv, 10);
      ctx.lineTo(xDiv, height - 30);
      ctx.setLineDash([2, 4]);
      ctx.lineWidth = 1;
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.18)';
      ctx.stroke();
      ctx.setLineDash([]);

      // ۱-ج v2.14.0 — خط اتصال نقطه‌چین از کندل شبح تا نشان پیش‌بینی + نقطهٔ لنگر
      const anchorY = Math.min(yHigh, yZoneTop - 6) - 6;
      ctx.beginPath();
      ctx.moveTo(xGhost, anchorY);
      ctx.lineTo(xGhost, 74);
      ctx.setLineDash([3, 3]);
      ctx.lineWidth = 1.25;
      ctx.strokeStyle = `rgba(${colors.main}, ${0.6 * breathWave})`;
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.beginPath();
      ctx.arc(xGhost, anchorY, 2.6, 0, Math.PI * 2);
      ctx.fillStyle = `rgba(${colors.core}, 0.95)`;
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

      // ۴) کندل شبح: فتیلهٔ پروژکشن + بدنه — در WAIT بدنه = جعبهٔ خط‌چینِ خالی
      //    (بدون هیچ ادعای جهتی؛ فقط ناحیهٔ عدم‌قطعیت متقارن)
      const bodyW = Math.max(4, barSpacing * 0.62);
      ctx.beginPath();
      ctx.moveTo(xGhost, yHigh);
      ctx.lineTo(xGhost, yLow);
      ctx.strokeStyle = `rgba(${colors.main}, ${0.85 * breathWave})`;
      ctx.lineWidth = 1.4;
      ctx.stroke();
      const isWaitBody = proj.direction === 'WAIT';
      const bodyTop = isWaitBody
        ? yEntry - Math.max(2, (yHigh - yLow) * 0.09)
        : Math.min(yEntry, yTarget);
      const bodyH = isWaitBody
        ? Math.max(4, (yHigh - yLow) * 0.18)
        : Math.max(2.5, Math.abs(yTarget - yEntry));
      ctx.beginPath();
      ctx.roundRect(xGhost - bodyW / 2, bodyTop, bodyW, bodyH, 2);
      if (isWaitBody) {
        ctx.fillStyle = `rgba(${colors.main}, ${0.10 * breathWave})`;
        ctx.fill();
        ctx.setLineDash([3, 3]);
        ctx.strokeStyle = `rgba(${colors.core}, ${0.9 * breathWave})`;
        ctx.lineWidth = 1.1;
        ctx.stroke();
        ctx.setLineDash([]);
      } else {
        ctx.fillStyle = `rgba(${colors.main}, ${0.32 * breathWave})`;
        ctx.fill();
        ctx.strokeStyle = `rgba(${colors.core}, ${0.92 * breathWave})`;
        ctx.lineWidth = 1.1;
        ctx.stroke();
      }

      // ۴-ب v2.14.0 — متن پیش‌بینی کنار کندل شبح: «کندل بعدی (+۵m) · فرضی»
      // (همان متن چارت دوم — بالای ناحیهٔ هدف می‌نشیند تا زیر HUD پایین چارت دفن نشود)
      const horizonMin = Math.max(1, Math.round(periodMs / 60_000));
      ctx.direction = 'rtl';
      ctx.font = '600 10.5px Vazirmatn, Tahoma, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillStyle = `rgba(${colors.main}, ${0.92 * breathWave})`;
      const labelY = Math.max(84, yZoneTop - 16);
      ctx.fillText(`کندل بعدی (+${faDigits(horizonMin)}m) · فرضی`, xGhost, labelY);
      ctx.direction = 'ltr';
      ctx.textAlign = 'start';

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

    // v2.13.0 — watchdog: اگر حلقه به هر دلیل درگذشته باشد هر ۲.۵s روشن می‌شود؛
    // در reduced-motion همین تایمر تصویر ثابت را با تایمر شمارش تازه می‌کند
    const watchdogId = window.setInterval(() => {
      if (overlayOnRef.current) startLoop();
    }, 2500);
    const onVisibility = () => {
      if (!document.hidden && overlayOnRef.current) startLoop();
    };
    document.addEventListener('visibilitychange', onVisibility);

    return () => {
      wakeLoopRef.current = null;
      isRunning = false;
      cancelAnimationFrame(rafId);
      if (retryTimer !== null) {
        window.clearTimeout(retryTimer);
        retryTimer = null;
      }
      window.clearInterval(watchdogId);
      document.removeEventListener('visibilitychange', onVisibility);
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

      {/* v2.14.0 — نوار اطلاعات بالا-چپ: همان المان چارت دوم (نماد · TF | BB · Target) */}
      <div
        dir="ltr"
        className="pointer-events-none absolute left-3 top-3 z-30 flex max-w-[58%] flex-wrap items-center gap-2.5 rounded-lg border border-[#1E293B] bg-[#090D16]/90 px-3 py-1.5 font-mono text-[11px] backdrop-blur-md"
      >
        <Crosshair className="h-3.5 w-3.5 shrink-0 text-slate-400" />
        <span className="whitespace-nowrap font-semibold text-slate-200">
          {asset.label} · {tfLabel}
        </span>
        <span className="text-slate-600" aria-hidden="true">|</span>
        <span className="inline-flex items-center gap-1.5 whitespace-nowrap text-blue-400/90">
          <Layers className="h-3.5 w-3.5" />
          <span>BB (20, 2.2)</span>
        </span>
        {showOverlay && projection && (
          <>
            <span className="text-slate-600" aria-hidden="true">·</span>
            <span className="inline-flex items-center gap-1.5 whitespace-nowrap text-slate-300">
              <Target className="h-3.5 w-3.5 text-slate-400" />
              <span>Target {projection.targetPriceLabel}</span>
            </span>
          </>
        )}
      </div>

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
            <div className="max-w-[92%] rounded-lg border border-amber-400/50 bg-amber-500/15 px-3 py-2 shadow-lg backdrop-blur-md">
              <div className="flex items-center justify-end gap-2">
                <BarChart3 className="h-3.5 w-3.5 shrink-0 text-amber-300" />
                <span className="text-[12px] font-bold text-amber-200">
                  انتظار WAIT — سیگنال صادر نشد
                </span>
                <span
                  dir="ltr"
                  className={`rounded bg-black/40 px-1.5 py-0.5 font-mono text-[11px] tabular-nums ${
                    isFinal15 ? 'text-rose-300' : 'text-slate-200'
                  }`}
                >
                  {clock}
                </span>
              </div>
              <div className="mt-1 flex flex-wrap items-center justify-end gap-x-2.5 gap-y-0.5 border-t border-amber-400/25 pt-1">
                <span className="text-[11px] font-semibold text-amber-300/95">
                  {waitSignal.short} · نزدیکی {faDigits(Math.round(waitSignal.closeness * 100))}٪
                </span>
                {prediction.thresholdInfo && (
                  <span
                    dir="ltr"
                    className="font-mono text-[10px] tabular-nums text-amber-200/70"
                  >
                    conf {faDigits(prediction.thresholdInfo.confidence)}% · min{' '}
                    {faDigits(prediction.thresholdInfo.minConfRequired)}% · layers{' '}
                    {faDigits(prediction.thresholdInfo.alignedLayers)}/
                    {faDigits(prediction.thresholdInfo.minLayersRequired)} · edge{' '}
                    {faDigits(prediction.thresholdInfo.scoreDiff)}/
                    {faDigits(prediction.thresholdInfo.minEdgeRequired)}
                  </span>
                )}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
