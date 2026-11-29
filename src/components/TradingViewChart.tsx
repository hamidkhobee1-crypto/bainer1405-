import { useEffect, useMemo, useRef, useState } from 'react';
import { Activity, BarChart3, Eye, EyeOff, Maximize2, Minimize2, TrendingUp } from 'lucide-react';
import { AssetConfig, Candle, QuantPrediction } from '../types/trading';
import type { HigherTimeframes } from '../services/marketData';
import { faDigits } from '../utils/fa';
import { describeWaitFactor } from '../utils/waitReason';
import { BezierNeonOverlay } from './BezierNeonOverlay';
import { QuantPredictionChart } from './QuantPredictionChart';

interface TradingViewChartProps {
  asset: AssetConfig;
  candles: Candle[];
  liveCandle?: Candle;
  prediction: QuantPrediction | null;
  remainingSeconds: number;
  /** کندل‌های تایم‌فریم بالاتر از موتور (۱m/۱۵m/۱h) — v2.3.0 */
  htf?: HigherTimeframes;
  /** v2.5.0 — پریود سیگنال برای زمان‌سنج چارت و برچسب‌ها */
  signalPeriodMs?: number;
}

type ChartMode = 'quant' | 'tradingview';
type ChartTf = '1m' | '5m' | '15m' | '1h';

const TF_LIST: Array<{ key: ChartTf; label: string }> = [
  { key: '1m', label: '۱m' },
  { key: '5m', label: '۵m' },
  { key: '15m', label: '۱۵m' },
  { key: '1h', label: '۱H' },
];

const TV_INTERVAL: Record<ChartTf, string> = { '1m': '1', '5m': '5', '15m': '15', '1h': '60' };

export function TradingViewChart({
  asset,
  candles,
  liveCandle,
  prediction,
  remainingSeconds,
  htf,
  signalPeriodMs = 300_000,
}: TradingViewChartProps) {
  const [chartMode, setChartMode] = useState<ChartMode>('quant');
  const [chartTf, setChartTf] = useState<ChartTf>('5m');
  const [expanded, setExpanded] = useState<boolean>(false);
  // v2.3.0 — پوشش نئون تزئینی پیش‌فرض خاموش است تا چارت حرفه‌ای و خوانا بماند (دکمهٔ فعال‌سازی موجود است)
  const [showNeonOverlay, setShowNeonOverlay] = useState<boolean>(false);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [widgetError, setWidgetError] = useState(false);

  // Merge live WebSocket candle once at parent level so both SVG chart and Canvas overlay share identical candle arrays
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

  // کندل‌های تایم‌فریم انتخابی — 5m از فید اصلی، بقیه از HTF موتور
  const tfCandles: Candle[] = useMemo(() => {
    if (chartTf === '5m') return mergedCandles;
    if (chartTf === '1m') return htf?.candles1m ?? [];
    if (chartTf === '15m') return htf?.candles15m ?? [];
    return htf?.candles1h ?? [];
  }, [chartTf, mergedCandles, htf]);

  // Escape بستن حالت تمام‌صفحه
  useEffect(() => {
    if (!expanded) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setExpanded(false);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [expanded]);

  // v2.10.0 — درخواست کاربر: «چارت پیش‌بینی باید با تریدینگ‌ویو هم نمایش داده بشود»
  // ورود به حالت TradingView به‌طور خودکار پوشش پیش‌بینی را روشن می‌کند (کاربر می‌تواند خاموش کند)
  useEffect(() => {
    if (chartMode === 'tradingview') setShowNeonOverlay(true);
  }, [chartMode]);

  useEffect(() => {
    if (chartMode !== 'tradingview') return;
    const container = containerRef.current;
    if (!container) return;

    setWidgetError(false);
    container.innerHTML = '';

    const widgetHost = document.createElement('div');
    widgetHost.className = 'tradingview-widget-container__widget h-full w-full';
    container.appendChild(widgetHost);

    const script = document.createElement('script');
    script.src = 'https://s3.tradingview.com/external-embedding/embed-widget-advanced-chart.js';
    script.type = 'text/javascript';
    script.async = true;
    script.onerror = () => setWidgetError(true);
    script.innerHTML = JSON.stringify({
      autosize: true,
      symbol: asset.tvSymbol,
      interval: TV_INTERVAL[chartTf],
      timezone: 'Asia/Tehran',
      theme: 'dark',
      style: '1',
      locale: 'en',
      backgroundColor: '#090D16',
      gridColor: 'rgba(30, 41, 59, 0.55)',
      allow_symbol_change: false,
      calendar: false,
      hide_side_toolbar: false,
      hide_top_toolbar: false,
      save_image: false,
      withdateranges: true,
      support_host: 'https://www.tradingview.com',
    });

    container.appendChild(script);

    return () => {
      container.innerHTML = '';
    };
  }, [asset.tvSymbol, chartMode, chartTf]);

  const showNeon = chartTf === '5m' && chartMode === 'quant';
  // v2.10.0 — پوشش پیش‌بینی در حالت TradingView هم فعال می‌شود (مسیر بزیه + مخروط پراکندگی + کارت جهت)
  const showTvOverlay = chartMode === 'tradingview' && !widgetError;
  // HUD دقیق موتور — تراز کانواس روی iframe شخص ثالث تقریبی است؛ اعداد رسمی فقط اینجا
  const entryStr = prediction
    ? prediction.entryPrice.toLocaleString('en-US', {
        minimumFractionDigits: asset.decimals,
        maximumFractionDigits: asset.decimals,
      })
    : '';
  const clock = `${String(Math.floor(remainingSeconds / 60)).padStart(2, '0')}:${String(
    remainingSeconds % 60
  ).padStart(2, '0')}`;
  const waitGap =
    prediction && prediction.direction === 'WAIT' && prediction.thresholdInfo
      ? prediction.thresholdInfo.hardBlocked
        ? 'بلوک سخت فعال — این چرخه سیگنال نمی‌دهد'
        : prediction.thresholdInfo.minConfRequired > prediction.confidence
        ? `فاصلهٔ ${faDigits(
            prediction.thresholdInfo.minConfRequired - prediction.confidence
          )} واحد تا آستانهٔ صدور ${faDigits(prediction.thresholdInfo.minConfRequired)}٪`
        : undefined
      : undefined;

  // v2.6.0 — شبیه‌ساز کندل بعدی برای تایم‌فریم‌های 5m و 15m (درخواست کاربر: «چرا در ۱۵ دقیقه شبیه‌ساز نیست؟»)
  const simTf = chartTf === '5m' || chartTf === '15m';
  const simHorizonMs = chartTf === '15m' ? 900_000 : 300_000;
  // زمان‌سنج داخل چارت فقط وقتی معنا دارد که پریود سیگنال با تایم‌فریم چارت یکی باشد
  const timerSynced = simHorizonMs === signalPeriodMs;
  const signalTfLabel = signalPeriodMs === 900_000 ? '۱۵m' : '۵m';
  const simNote =
    simTf && !timerSynced
      ? `جهت از تصمیم رسمی کندل ${signalTfLabel} می‌آید — برای زمان‌سنج و تسویهٔ همین تایم‌فریم، پریود سیگنال را روی ${
          chartTf === '15m' ? '۱۵m' : '۵m'
        } بگذارید`
      : undefined;
  // برچسب فارسی تایم‌فریم برای نوار چارت (v2.6.0 — ارقام فارسی)
  const tfLabelFa = TF_LIST.find((t) => t.key === chartTf)?.label ?? chartTf;

  const chartBody = (
    <div className="relative flex-1 bg-[#090D16]">
      {chartMode === 'quant' ? (
        tfCandles.length > 0 ? (
          <QuantPredictionChart
            asset={asset}
            candles={tfCandles}
            prediction={simTf ? prediction : null}
            remainingSeconds={remainingSeconds}
            variant={simTf ? 'prediction' : 'candles'}
            tfLabel={tfLabelFa}
            periodMs={signalPeriodMs}
            simPeriodMs={simHorizonMs}
            timerSynced={timerSynced}
            simNote={simNote}
          />
        ) : (
          <div className="flex h-full flex-col items-center justify-center gap-2 p-6 text-center text-xs text-slate-400">
            <BarChart3 className="h-7 w-7 text-slate-500" />
            <p>در حال دریافت کندل‌های {tfLabelFa}…</p>
          </div>
        )
      ) : widgetError ? (
        <div className="flex h-full flex-col items-center justify-center gap-2 p-6 text-center text-sm text-slate-400">
          <BarChart3 className="h-8 w-8 text-slate-500" />
          <p>امکان بارگذاری ویجت TradingView در این شبکه وجود ندارد.</p>
        </div>
      ) : (
        <div
          ref={containerRef}
          key={`${asset.tvSymbol}-${chartTf}`}
          className="tradingview-widget-container h-full w-full"
        />
      )}

      {/* Optimized Canvas Overlay rendering smooth Bézier trajectory with Neon Glow & Fade-in/out */}
      {showNeon && (
        <BezierNeonOverlay
          asset={asset}
          candles={mergedCandles}
          prediction={prediction}
          remainingSeconds={remainingSeconds}
          mode={chartMode}
          visible={showNeonOverlay}
          periodMs={signalPeriodMs}
        />
      )}

      {/* v2.10.0 — پیش‌بینی روی چارت واقعی TradingView: پوشش هنری + HUD دقیق اعداد موتور */}
      {showTvOverlay && (
        <BezierNeonOverlay
          asset={asset}
          candles={tfCandles}
          prediction={prediction}
          remainingSeconds={remainingSeconds}
          mode="tradingview"
          visible={showNeonOverlay}
          periodMs={signalPeriodMs}
          tfLabel={tfLabelFa}
        />
      )}
      {showTvOverlay && (
        <div className="pointer-events-none absolute inset-x-2 bottom-2 z-30 rounded-xl border border-[#1E293B]/80 bg-[#090D16]/88 px-3 py-2 backdrop-blur-md">
          <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[10px] font-medium text-slate-500">پیش‌بینی موتور</span>
              {prediction ? (
                <>
                  {prediction.direction === 'CALL' ? (
                    <span className="rounded-md border border-emerald-500/30 bg-emerald-500/15 px-1.5 py-0.5 text-[11px] font-bold text-emerald-300">
                      خرید CALL
                    </span>
                  ) : prediction.direction === 'PUT' ? (
                    <span className="rounded-md border border-rose-500/30 bg-rose-500/15 px-1.5 py-0.5 text-[11px] font-bold text-rose-300">
                      فروش PUT
                    </span>
                  ) : (
                    <span className="rounded-md border border-amber-500/30 bg-amber-500/15 px-1.5 py-0.5 text-[11px] font-bold text-amber-300">
                      انتظار WAIT
                    </span>
                  )}
                  <span className="text-[11px] text-slate-300">
                    اطمینان {faDigits(prediction.confidence)}٪
                  </span>
                  <span dir="ltr" className="font-mono text-[11px] text-slate-400">
                    {faDigits(entryStr)}
                  </span>
                </>
              ) : (
                <span className="text-[11px] text-slate-400">در انتظار ارزیابی موتور…</span>
              )}
            </div>
            <div className="flex items-center gap-2">
              {waitGap && <span className="text-[11px] text-amber-300/80">{waitGap}</span>}
              {prediction && (
                <span className="font-mono text-[11px] text-slate-300">
                  بسته‌شدن {faDigits(clock)}
                </span>
              )}
            </div>
          </div>

          {/* v2.11.0 — ردیف دوم HUD: آینهٔ کارت سیگنال روی چارت تریدینگ‌ویو (درخواست کاربر) */}
          {prediction && (
            <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-[#1E293B]/60 pt-1">
              {prediction.direction === 'WAIT' && prediction.thresholdInfo ? (
                (() => {
                  const ti = prediction.thresholdInfo;
                  const f = describeWaitFactor(prediction);
                  return (
                    <>
                      <span className="text-[11px] font-semibold text-amber-300/90">
                        چرا WAIT؟ — {f.short} · نزدیکی {faDigits(Math.round(f.closeness * 100))}٪
                      </span>
                      <span
                        dir="ltr"
                        className="font-mono text-[10px] tabular-nums text-slate-400"
                      >
                        conf {faDigits(ti.confidence)}% · min {faDigits(ti.minConfRequired)}% ·
                        layers {faDigits(ti.alignedLayers)}/{faDigits(ti.minLayersRequired)} · edge{' '}
                        {faDigits(ti.scoreDiff)}/{faDigits(ti.minEdgeRequired)}
                      </span>
                      {ti.hardBlockKind && (
                        <span className="rounded bg-rose-500/10 px-1.5 py-0.5 font-mono text-[10px] text-rose-300">
                          block: {ti.hardBlockKind}
                        </span>
                      )}
                    </>
                  );
                })()
              ) : (
                <>
                  <span className="text-[11px] text-slate-400">
                    سشن {prediction.sessionName}
                    {prediction.isOptimalSession ? ' ★' : ''}
                  </span>
                  {prediction.volatilityBlocked && (
                    <span className="rounded bg-amber-500/10 px-1.5 py-0.5 text-[10px] text-amber-300">
                      بلوک نوسان فعال
                    </span>
                  )}
                </>
              )}
            </div>
          )}

          <p className="mt-1 text-[10px] leading-3 text-slate-500">
            پنجرهٔ شبیه‌ساز کندل با مقیاس داخلی مستقل رسم می‌شود — اعداد دقیق تصمیم موتور در همین نوار
          </p>
        </div>
      )}
    </div>
  );

  const chartHeader = (
    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#1E293B] px-3 py-2 sm:px-4">
      <div className="flex min-w-0 items-center gap-2 text-xs text-slate-300">
        {chartMode === 'quant' ? (
          <TrendingUp className="h-4 w-4 shrink-0 text-emerald-400" />
        ) : (
          <BarChart3 className="h-4 w-4 shrink-0 text-emerald-400" />
        )}
        <span className="whitespace-nowrap font-medium">
          {chartMode === 'quant' ? 'نمودار پیش‌بینی کندل بعدی' : 'نمودار زنده TradingView'}
        </span>
        <span className="hidden text-slate-600 sm:inline" aria-hidden="true">
          ·
        </span>
        <span dir="ltr" className="hidden whitespace-nowrap font-mono text-slate-400 sm:inline">
          {asset.label}
        </span>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {/* v2.3.0 — انتخابگر تایم‌فریم چارت: 1m / 5m / 15m / 1H */}
        <div
          role="group"
          aria-label="انتخاب تایم‌فریم نمودار"
          className="flex items-center gap-0.5 rounded-lg border border-[#1E293B] bg-[#090D16] p-0.5"
        >
          {TF_LIST.map((tf) => (
            <button
              key={tf.key}
              type="button"
              onClick={() => setChartTf(tf.key)}
              aria-pressed={chartTf === tf.key}
              title={`نمودار تایم‌فریم ${tf.label}${
                tf.key !== '5m' ? ' — بدون پیش‌بینی، صرفاً دید تایم‌فریم بالاتر' : ''
              }`}
              className={`rounded-md px-2 py-1 font-mono text-[11px] font-semibold transition-colors ${
                chartTf === tf.key
                  ? 'bg-emerald-500/15 text-emerald-300'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              {tf.label}
            </button>
          ))}
        </div>

        {/* Neon Canvas Trajectory Overlay Toggle — v2.10.0: در حالت TradingView هم (پوشش پیش‌بینی) */}
        {(showNeon || showTvOverlay) && (
          <button
            type="button"
            onClick={() => setShowNeonOverlay((prev) => !prev)}
            aria-pressed={showNeonOverlay}
            title={
              showTvOverlay
                ? 'نمایش/پنهان‌سازی شبیه‌ساز کندل روی چارت تریدینگ‌ویو'
                : 'پوشش مسیر نئون روی پیش‌بینی کندل بعدی (تزئینی)'
            }
            className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 ${
              showNeonOverlay
                ? 'border-emerald-500/40 bg-emerald-500/12 text-emerald-300'
                : 'border-[#1E293B] bg-[#090D16] text-slate-400 hover:text-slate-200'
            }`}
          >
            {showNeonOverlay ? (
              <Eye className="h-3.5 w-3.5" />
            ) : (
              <EyeOff className="h-3.5 w-3.5" />
            )}
            <span className="hidden sm:inline">
              {showTvOverlay ? 'شبیه‌ساز کندل' : 'مسیر نئون'}
            </span>
          </button>
        )}

        {/* Chart Mode Switcher */}
        <div className="flex items-center gap-1 rounded-lg border border-[#1E293B] bg-[#090D16] p-0.5">
          <button
            type="button"
            onClick={() => setChartMode('quant')}
            className={`inline-flex items-center gap-1 whitespace-nowrap rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
              chartMode === 'quant'
                ? 'bg-emerald-500/15 text-emerald-300'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <Activity className="h-3 w-3" />
            <span>پیش‌بینی</span>
          </button>
          <button
            type="button"
            onClick={() => setChartMode('tradingview')}
            className={`whitespace-nowrap rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
              chartMode === 'tradingview'
                ? 'bg-slate-800 text-slate-100'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            TradingView
          </button>
        </div>

        {/* v2.3.0 — تمام‌صفحه: چارت با همان کیفیت وکتور در اندازهٔ کامل باز می‌شود (Escape = بستن) */}
        <button
          type="button"
          onClick={() => setExpanded((prev) => !prev)}
          aria-pressed={expanded}
          title={expanded ? 'بازگشت از تمام‌صفحه (Escape)' : 'نمایش چارت در تمام‌صفحه — بدون افت کیفیت'}
          className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-[#1E293B] bg-[#090D16] text-slate-400 transition-colors hover:border-slate-700 hover:text-slate-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
        >
          {expanded ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}
        </button>
      </div>
    </div>
  );

  const sectionClass = `flex flex-col overflow-hidden rounded-xl border border-[#1E293B] bg-[#111827]/80 backdrop-blur-md ${
    expanded
      ? 'h-full w-full'
      : 'h-[400px] sm:h-[460px] lg:h-full lg:min-h-[520px] xl:min-h-[560px]'
  }`;

  if (expanded) {
    return (
      <div className="fixed inset-0 z-50 flex flex-col bg-[#090D16]/97 p-2 backdrop-blur-md sm:p-4">
        <section aria-label={`نمودار تمام‌صفحه ${asset.label}`} className={sectionClass}>
          {chartHeader}
          {chartBody}
        </section>
        <p className="mt-2 shrink-0 text-center text-[11px] text-slate-500">
          برای بستن، کلید Escape یا دکمهٔ بالا را بزنید
        </p>
      </div>
    );
  }

  return (
    <section aria-label={`نمودار زنده و پیش‌بینی ۵ دقیقه‌ای ${asset.label}`} className={sectionClass}>
      {chartHeader}
      {chartBody}
    </section>
  );
}
