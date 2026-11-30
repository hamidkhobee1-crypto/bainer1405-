import { useEffect, useMemo, useState } from 'react';
import { Activity, BarChart3, Eye, EyeOff, Maximize2, Minimize2, TrendingUp } from 'lucide-react';
import { AssetConfig, Candle, QuantPrediction } from '../types/trading';
import type { HigherTimeframes } from '../services/marketData';
import { faDigits } from '../utils/fa';
import { describeWaitFactor } from '../utils/waitReason';
import { BezierNeonOverlay } from './BezierNeonOverlay';
import { QuantPredictionChart } from './QuantPredictionChart';
import { TvLiveChart } from './TvLiveChart';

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
  // پوشش نئون تزئینی حالت quant — پیش‌فرض خاموش تا چارت حرفه‌ای بماند (v2.3.0)
  const [showNeonOverlay, setShowNeonOverlay] = useState<boolean>(false);
  // v2.12.0 — پوشش دقیق پیش‌بینی روی چارت TradingView — پیش‌فرض روشن (خودِ محصول)
  const [showTvOverlay, setShowTvOverlay] = useState<boolean>(true);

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

  const showNeon = chartTf === '5m' && chartMode === 'quant';
  // v2.12.0 — پوشش پیش‌بینی فقط روی تایم‌فریمِ هم‌پریود با سیگنال معنا دارد
  const overlayTfKey: ChartTf = signalPeriodMs === 900_000 ? '15m' : '5m';
  const tvOverlayActive = chartTf === overlayTfKey;

  // HUD دقیق موتور — آینهٔ متنی کارت سیگنال زیر چارت TradingView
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

  // v2.6.0 — شبیه‌ساز کندل بعدی برای تایم‌فریم‌های 5m و 15m در حالت پیش‌بینی
  const simTf = chartTf === '5m' || chartTf === '15m';
  const simHorizonMs = chartTf === '15m' ? 900_000 : 300_000;
  const timerSynced = simHorizonMs === signalPeriodMs;
  const signalTfLabel = signalPeriodMs === 900_000 ? '۱۵m' : '۵m';
  const simNote =
    simTf && !timerSynced
      ? `جهت از تصمیم رسمی کندل ${signalTfLabel} می‌آید — برای زمان‌سنج و تسویهٔ همین تایم‌فریم، پریود سیگنال را روی ${
          chartTf === '15m' ? '۱۵m' : '۵m'
        } بگذارید`
      : undefined;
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
      ) : (
        /* v2.12.0 — چارت زنده با موتور رسم TradingView (lightweight-charts):
           کندل‌های واقعی فید زنده + اورلی قیمت‌دقیق (بادبزن، کندل شبح، نشان سیگنال).
           iframe بستهٔ embed حذف شد — در آن هیچ اورلی قابل‌ترسیم نبود و «چیزی روی
           چارت نیست» دقیقاً از همین‌جا می‌آمد. */
        <TvLiveChart
          asset={asset}
          candles={tfCandles}
          liveCandle={chartTf === '5m' ? liveCandle : undefined}
          prediction={tvOverlayActive ? prediction : null}
          remainingSeconds={remainingSeconds}
          periodMs={signalPeriodMs}
          showOverlay={showTvOverlay}
          tfLabel={tfLabelFa}
        />
      )}

      {/* پوشش نئون تزئینی حالت پیش‌بینی (SVG داخلی) */}
      {showNeon && (
        <BezierNeonOverlay
          asset={asset}
          candles={mergedCandles}
          prediction={prediction}
          remainingSeconds={remainingSeconds}
          visible={showNeonOverlay}
          periodMs={signalPeriodMs}
        />
      )}

      {/* v2.12.0 — HUD دقیق اعداد موتور زیر چارت TradingView */}
      {chartMode === 'tradingview' && (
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

          {/* ردیف دوم HUD: آینهٔ کارت سیگنال (سشن / چرا WAIT) */}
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
            پوشش پیش‌بینی با مقیاس واقعی چارت رسم می‌شود — اعداد دقیق تصمیم موتور در همین نوار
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
        {/* انتخابگر تایم‌فریم چارت: 1m / 5m / 15m / 1H */}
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
                tf.key !== overlayTfKey ? ' — بدون پوشش پیش‌بینی، صرفاً دید تایم‌فریم' : ''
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

        {/* Toggle پوشش — برچسب بر اساس حالت فعلی چارت */}
        <button
          type="button"
          onClick={() =>
            chartMode === 'tradingview'
              ? setShowTvOverlay((prev) => !prev)
              : setShowNeonOverlay((prev) => !prev)
          }
          aria-pressed={chartMode === 'tradingview' ? showTvOverlay : showNeonOverlay}
          title={
            chartMode === 'tradingview'
              ? 'نمایش/پنهان‌سازی پوشش پیش‌بینی روی چارت (بادبزن + کندل شبح + نشان سیگنال)'
              : 'پوشش مسیر نئون روی پیش‌بینی کندل بعدی (تزئینی)'
          }
          className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 ${
            (chartMode === 'tradingview' ? showTvOverlay : showNeonOverlay)
              ? 'border-emerald-500/40 bg-emerald-500/12 text-emerald-300'
              : 'border-[#1E293B] bg-[#090D16] text-slate-400 hover:text-slate-200'
          }`}
        >
          {(chartMode === 'tradingview' ? showTvOverlay : showNeonOverlay) ? (
            <Eye className="h-3.5 w-3.5" />
          ) : (
            <EyeOff className="h-3.5 w-3.5" />
          )}
          <span className="hidden sm:inline">
            {chartMode === 'tradingview' ? 'پوشش پیش‌بینی' : 'مسیر نئون'}
          </span>
        </button>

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

        {/* تمام‌صفحه: Escape = بستن */}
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
