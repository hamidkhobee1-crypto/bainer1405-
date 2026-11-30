import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, Radar, ShieldAlert, TrendingDown, TrendingUp, X } from 'lucide-react';
import { AccuracyPanel } from './components/AccuracyPanel';
import { AssetTabs } from './components/AssetTabs';
import { CountdownTimer } from './components/CountdownTimer';
import { Header } from './components/Header';
import { OpportunityRadar } from './components/OpportunityRadar';
import { SignalCard } from './components/SignalCard';
import { SignalHistoryTable } from './components/SignalHistoryTable';
import { TradingViewChart } from './components/TradingViewChart';
import { APP_VERSION } from './version';
import { ASSET_MAP, ASSETS, FIVE_MINUTES_MS } from './constants/assets';
import {
  breakerState,
  isOtcWeekend,
  LAYER_STATS_KEY,
  LAYER_STATS_WINDOW,
  type LayerStatsMap,
} from './engine/filters';
import {
  backtestStrategy,
  runDecision,
  trimLayerStats,
  type BacktestResult,
  type DecisionOutcome,
} from './engine/gatekeeper';
import { decide, type DecisionOutput } from './engine/decision';
import { runWalkForwardBacktest, type WalkForwardResult } from './engine/walkforward';
import { buildAccuracyContext } from './engine/accuracy';
import { getSessionStatus, selectBestOpportunity } from './engine/quantEngine';
import { QuantSuite } from './components/QuantSuite';
import { isSettlementSourceAllowed, settlementPolicyFor } from './engine/settlement';
import type { CalibrationModel } from './engine/calibration';
import {
  APPROX_SETTLE_DELAY_MS,
  judgeSignal,
  pickApproximateCandle,
  pickExactClosedCandle,
  reconcileSettledRecord,
  settleQualityForSource,
} from './engine/settlement';
import {
  fetchExactCandleByOpenTime,
  fetchHigherTimeframes,
  fetchLiveTickers,
  fetchMarketCandles,
  type HigherTimeframes,
} from './services/marketData';
import { fetchCvdSnapshot, fetchDepthSnapshot } from './services/orderFlow';
import {
  cancelPendingPush,
  clearServerSignals,
  fetchNewsEvents,
  fetchServerSignals,
  fetchServerStats,
  getHistoryClearedAt,
  mergeRecords,
  queuePushSignals,
  serverSyncStatus,
  type CalendarEvent,
  type ServerStats,
} from './services/historyApi';
import { subscribeBinanceKlineStream } from './services/realtimeStream';
import {
  AssetId,
  Candle,
  MarketDataSource,
  QuantPrediction,
  SignalPeriod,
  SignalRecord,
  TickerSnapshot,
} from './types/trading';
import { playSignalChime, unlockAudioContext } from './utils/audio';
import { faDigits } from './utils/fa';

const STORAGE_SIGNALS_KEY = 'quant_oracle_signals_v1';
const STORAGE_SOUND_KEY = 'quant_oracle_sound_v1';
const STORAGE_TF_KEY = 'quant_oracle_signal_tf_v1';
const STORAGE_OTC_KEY = 'quant_oracle_otc_day_v1';
const FIFTEEN_MINUTES_MS = 900_000;

function periodMsOf(tf: SignalPeriod): number {
  return tf === '15m' ? FIFTEEN_MINUTES_MS : FIVE_MINUTES_MS;
}

function closedCandleKey(assetId: AssetId, tf: SignalPeriod, time: number): string {
  return `${assetId}:${tf}:${time}`;
}

function loadStoredSignalTf(): SignalPeriod {
  try {
    return localStorage.getItem(STORAGE_TF_KEY) === '15m' ? '15m' : '5m';
  } catch {
    return '5m';
  }
}

/** OTC هشدار هر روز یک بار نشان داده می‌شود؛ کاربر می‌تواند حذفش کند (v2.5.0) */
function loadOtcDismissedDay(): string | null {
  try {
    return localStorage.getItem(STORAGE_OTC_KEY);
  } catch {
    return null;
  }
}

function dayKeyOf(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

function loadLayerStats(assetId: AssetId, tf: SignalPeriod = '5m'): LayerStatsMap {
  try {
    const scopedKey = `${LAYER_STATS_KEY}:${assetId}:${tf}`;
    const raw = localStorage.getItem(scopedKey) ?? (tf === '5m' ? localStorage.getItem(`${LAYER_STATS_KEY}:${assetId}`) : null);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object') return parsed as LayerStatsMap;
  } catch {
    // Ignore
  }
  return {};
}

function saveLayerStats(assetId: AssetId, stats: LayerStatsMap, tf: SignalPeriod = '5m'): void {
  try {
    localStorage.setItem(`${LAYER_STATS_KEY}:${assetId}:${tf}`, JSON.stringify(stats));
  } catch {
    // Ignore quota
  }
}

/** ادغام آمار قدیمی و جدید هر لایه با سقف پنجرهٔ ۵۰ نمونه */
function mergeLayerStats(prev: LayerStatsMap, fresh: LayerStatsMap): LayerStatsMap {
  const merged: LayerStatsMap = { ...prev };
  for (const [id, st] of Object.entries(fresh)) {
    const p = merged[id] ?? { wins: 0, losses: 0 };
    merged[id] = {
      wins: Math.min(LAYER_STATS_WINDOW, p.wins + st.wins),
      losses: Math.min(LAYER_STATS_WINDOW, p.losses + st.losses),
    };
  }
  return trimLayerStats(merged);
}

function loadStoredSignals(): SignalRecord[] {
  try {
    const raw = localStorage.getItem(STORAGE_SIGNALS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];

    return parsed
      .filter((item): item is Partial<SignalRecord> => Boolean(item && typeof item === 'object'))
      .map((item) => {
        const assetId: AssetId =
          item.assetId && item.assetId in ASSET_MAP ? item.assetId : 'BTCUSDT';
        const asset = ASSET_MAP[assetId];
        const issuedAt =
          typeof item.issuedAt === 'number' && Number.isFinite(item.issuedAt)
            ? item.issuedAt
            : Date.now() - FIVE_MINUTES_MS;
        const fallbackOpen = Math.floor(issuedAt / FIVE_MINUTES_MS) * FIVE_MINUTES_MS;
        const candleOpenTime =
          typeof item.candleOpenTime === 'number' && Number.isFinite(item.candleOpenTime)
            ? item.candleOpenTime
            : fallbackOpen;
        const candleCloseTime =
          typeof item.candleCloseTime === 'number' && Number.isFinite(item.candleCloseTime)
            ? item.candleCloseTime
            : candleOpenTime + FIVE_MINUTES_MS;

        return reconcileSettledRecord({
          id: typeof item.id === 'string' ? item.id : `${assetId}-${issuedAt}`,
          issuedAt,
          candleOpenTime,
          candleCloseTime,
          assetId,
          assetLabel: typeof item.assetLabel === 'string' ? item.assetLabel : asset.label,
          direction: item.direction === 'PUT' ? 'PUT' : 'CALL',
          confidence:
            typeof item.confidence === 'number' && Number.isFinite(item.confidence)
              ? item.confidence
              : 68,
          entryPrice:
            typeof item.entryPrice === 'number' && Number.isFinite(item.entryPrice)
              ? item.entryPrice
              : asset.basePrice,
          closePrice:
            typeof item.closePrice === 'number' && Number.isFinite(item.closePrice)
              ? item.closePrice
              : undefined,
          status:
            item.status === 'WIN' ||
            item.status === 'LOSS' ||
            item.status === 'TIE' ||
            item.status === 'PENDING'
              ? item.status
              : 'PENDING',
          reasons: Array.isArray(item.reasons) ? item.reasons : [],
          decimals:
            typeof item.decimals === 'number' && Number.isFinite(item.decimals)
              ? item.decimals
              : asset.decimals,
          entryQuote:
            typeof item.entryQuote === 'number' && Number.isFinite(item.entryQuote)
              ? item.entryQuote
              : undefined,
          settleSource:
            typeof item.settleSource === 'string'
              ? (item.settleSource as MarketDataSource)
              : undefined,
          settleQuality:
            item.settleQuality === 'approximate' || item.settleQuality === 'exact'
              ? item.settleQuality
              : undefined,
        });
      });
  } catch {
    return [];
  }
}

function loadStoredSound(): boolean {
  try {
    const raw = localStorage.getItem(STORAGE_SOUND_KEY);
    return raw === null ? true : raw === 'true';
  } catch {
    return true;
  }
}

function getRemainingSeconds(nowMs: number, periodMs: number = FIVE_MINUTES_MS): number {
  const candleEnd = (Math.floor(nowMs / periodMs) + 1) * periodMs;
  return Math.max(0, Math.floor((candleEnd - nowMs) / 1000));
}

export default function App() {
  const [selectedAssetId, setSelectedAssetId] = useState<AssetId>('BTCUSDT');
  const [soundEnabled, setSoundEnabled] = useState<boolean>(loadStoredSound);
  const [signals, setSignals] = useState<SignalRecord[]>(loadStoredSignals);
  const [tickers, setTickers] = useState<Partial<Record<AssetId, TickerSnapshot>>>({});
  const [predictions, setPredictions] = useState<Partial<Record<AssetId, DecisionOutcome>>>({});
  const [candlesByAsset, setCandlesByAsset] = useState<Partial<Record<AssetId, Candle[]>>>({});
  const [liveCandles, setLiveCandles] = useState<Partial<Record<AssetId, Candle>>>({});
  const [loading, setLoading] = useState<boolean>(true);
  const [wsConnected, setWsConnected] = useState<boolean>(false);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [remainingSeconds, setRemainingSeconds] = useState<number>(() =>
    getRemainingSeconds(Date.now(), periodMsOf(loadStoredSignalTf()))
  );
  const [lastAutoTriggerAt, setLastAutoTriggerAt] = useState<number | null>(null);
  const [sessionState, setSessionState] = useState(() => getSessionStatus(new Date()));
  const [scanningAll, setScanningAll] = useState<boolean>(false);
  // v2.11.0 — تب کهنه: اگر نسخهٔ مستقر سرور جلوتر از APP_VERSION باشد، بنر رفرش ظاهر می‌شود
  const [staleVersion, setStaleVersion] = useState<boolean>(false);

  // v2.11.0 — پایش نسخهٔ مستقر (فوری + هر ۳ دقیقه): ریشهٔ «ویژگی روی چارت دیده نمی‌شود» تبِ بازمانده از پیش از استقرار بود
  useEffect(() => {
    let cancelled = false;
    const check = async () => {
      try {
        const res = await fetch('/api/health', { cache: 'no-store' });
        if (!res.ok || cancelled) return;
        const data = (await res.json()) as { version?: string };
        if (!cancelled && data.version && data.version !== APP_VERSION) {
          setStaleVersion(true);
        }
      } catch {
        /* dev/آفلاین — بی‌اثر */
      }
    };
    check();
    const id = window.setInterval(check, 180_000);
    return () => {
      cancelled = true;
      window.clearInterval(id);
    };
  }, []);
  const [backtestInfo, setBacktestInfo] = useState<Partial<Record<AssetId, BacktestResult>>>({});
  const [serverStats, setServerStats] = useState<ServerStats | null>(null);
  const [newsEvents, setNewsEvents] = useState<CalendarEvent[] | undefined>(undefined);
  const [streamLatencyMs, setStreamLatencyMs] = useState<number | null>(null);
  const [wfInfo, setWfInfo] = useState<Partial<Record<AssetId, WalkForwardResult>>>({});
  const [wfRunning, setWfRunning] = useState<boolean>(false);
  // v2.3.0 — کندل‌های تایم‌فریم بالاتر (۱m/۱۵m/۱h) برای نمایش چارت؛ جهتشان از قبل در موتور لحاظ می‌شود
  const [htfByAsset, setHtfByAsset] = useState<Partial<Record<AssetId, HigherTimeframes>>>({});
  // v2.5.0 — پریود سیگنال: موتور روی کندل ۵m یا ۱۵m تصمیم می‌گیرد (درخواست: «اسکن برای ۱۵ دقیقه هم اعمال شود»)
  const [signalTf, setSignalTf] = useState<SignalPeriod>(loadStoredSignalTf);
  const [otcDismissedDay, setOtcDismissedDay] = useState<string | null>(loadOtcDismissedDay);

  const newsEventsRef = useRef<CalendarEvent[] | undefined>(undefined);
  const streamLatencyRef = useRef<number | null>(null);
  const backtestCacheRef = useRef<Map<string, { key: number; result: BacktestResult }>>(new Map());
  const wfCacheRef = useRef<Map<string, { key: number; result: WalkForwardResult }>>(new Map());

  const candlesCacheRef = useRef<Partial<Record<AssetId, Candle[]>>>({});
  const closedKlinesRef = useRef<Record<string, Candle>>({});
  const syncedEntryIdsRef = useRef<Set<string>>(new Set());
  const sourceCacheRef = useRef<Partial<Record<AssetId, MarketDataSource>>>({});
  const signalsRef = useRef<SignalRecord[]>(signals);
  const tickersRef = useRef<Partial<Record<AssetId, TickerSnapshot>>>(tickers);
  const liveCandlesRef = useRef<Partial<Record<AssetId, Candle>>>(liveCandles);
  const settlingRef = useRef<boolean>(false);
  const triggeredBucketRef = useRef<number | null>(null);
  const lastOpenedBucketRef = useRef<number>(Math.floor(Date.now() / FIVE_MINUTES_MS));
  const selectedAssetRef = useRef<AssetId>(selectedAssetId);
  const soundEnabledRef = useRef<boolean>(soundEnabled);
  const remainingSecRef = useRef<number>(remainingSeconds);
  const scanningRef = useRef<boolean>(scanningAll);
  const signalTfRef = useRef<SignalPeriod>(signalTf);
  // v4.0.0 — مدل کالیبراسیون فعال (از /api/calibration) — احتمال اعلامی فقط از دادهٔ تسویه‌شدهٔ واقعی
  const calibrationModelRef = useRef<CalibrationModel | null>(null);

  useEffect(() => {
    selectedAssetRef.current = selectedAssetId;
  }, [selectedAssetId]);

  useEffect(() => {
    scanningRef.current = scanningAll;
  }, [scanningAll]);

  useEffect(() => {
    signalTfRef.current = signalTf;
    try {
      localStorage.setItem(STORAGE_TF_KEY, signalTf);
    } catch {
      // Ignore
    }
  }, [signalTf]);

  useEffect(() => {
    signalsRef.current = signals;
    try {
      localStorage.setItem(STORAGE_SIGNALS_KEY, JSON.stringify(signals.slice(0, 100)));
    } catch {
      // Ignore storage quota errors
    }
    // همگام‌سازی ابری: upsert debounce شدهٔ همهٔ رکوردها (در نبود Worker → شکست نرم)
    queuePushSignals(signals);
  }, [signals]);

  useEffect(() => {
    tickersRef.current = tickers;
  }, [tickers]);

  useEffect(() => {
    liveCandlesRef.current = liveCandles;
  }, [liveCandles]);

  useEffect(() => {
    soundEnabledRef.current = soundEnabled;
    try {
      localStorage.setItem(STORAGE_SOUND_KEY, String(soundEnabled));
    } catch {
      // Ignore storage quota errors
    }
  }, [soundEnabled]);

  const activeAsset = ASSET_MAP[selectedAssetId];

  const recordSignalEntry = useCallback(
    (
      pred: QuantPrediction,
      customEntryPrice?: number,
      isOfficial = false,
      officialTargetOpenTime?: number
    ) => {
      if (pred.direction !== 'CALL' && pred.direction !== 'PUT') return;
      const asset = ASSET_MAP[pred.assetId];
      const now = Date.now();

      // ترمز اضطراری: ۳ باخت متوالی روی این دارایی → صدور مسدود (فقط سیگنال رسمی)
      if (isOfficial && breakerState(signalsRef.current, asset.id, now).active) return;

      // v2.5.0 — پریود سیگنال از خروجی موتور (۵m یا ۱۵m)
      const predTf = (pred as { tf?: SignalPeriod }).tf;
      const tf: SignalPeriod = predTf ?? signalTfRef.current ?? '5m';
      const pMs = periodMsOf(tf);
      const currentCandleStart = Math.floor(now / pMs) * pMs;
      const currentCandleClose = currentCandleStart + pMs;
      const secsLeftInCurrent = Math.max(0, Math.floor((currentCandleClose - now) / 1000));

      // Official :05 trigger (or manual entry in the last 60s) targets the NEXT candle.
      const targetNextCandle = isOfficial || secsLeftInCurrent <= 60;
      const targetOpenTime =
        officialTargetOpenTime ?? (targetNextCandle ? currentCandleClose : currentCandleStart);
      const targetCloseTime = targetOpenTime + pMs;

      // Always capture the freshest live market price instead of potentially stale REST entryPrice
      const liveTicker = tickersRef.current[pred.assetId];
      const liveCandle = liveCandlesRef.current[pred.assetId];
      const freshestPrice =
        liveTicker && now - liveTicker.updatedAt < 10_000
          ? liveTicker.price
          : liveCandle?.close ?? pred.entryPrice;
      const entry = customEntryPrice ?? freshestPrice;

      if (soundEnabledRef.current) {
        playSignalChime(pred.direction);
      }

      const newRecord: SignalRecord = {
        id: `${asset.id}-${now}`,
        issuedAt: now,
        candleOpenTime: targetOpenTime,
        candleCloseTime: targetCloseTime,
        assetId: asset.id,
        assetLabel: asset.label,
        direction: pred.direction,
        confidence: pred.confidence,
        entryPrice: entry,
        entryQuote: entry,
        status: 'PENDING',
        reasons: pred.reasons,
        decimals: asset.decimals,
        tf,
        // ---- v4.0.0 — الزامات §15: نسخهٔ استراتژی/مدل/منبع داده + رژیم + احتمال کالیبره ----
        ...((): Partial<SignalRecord> => {
          const d = pred as Partial<DecisionOutput>;
          return {
            entrySource: d.entrySource,
            strategyVersion: d.strategyVersion,
            decisionVersion: d.decisionVersion,
            weightsVersion: d.weightsVersion,
            marketRegime: d.regime?.label,
            finalTier: d.finalDirectionV4,
            dataQualityScore: d.dataQuality?.qualityScore,
            calibratedProbability: d.calibratedProbability?.displayPct,
            modelVersion: d.decisionVersion,
          };
        })(),
      };

      // Mid-candle manual entries stay locked at the exact click price
      if (!targetNextCandle) {
        syncedEntryIdsRef.current.add(newRecord.id);
      }

      setSignals((prev) => [newRecord, ...prev].slice(0, 100));
    },
    []
  );

  /** بک‌تست استراتژی روی کندل‌های بسته‌شدهٔ اخیر — غیرمسدودکننده، با کش هر کندل */
  const runBacktestForAsset = useCallback(
    async (assetId: AssetId, candles: Candle[], tf: SignalPeriod = '5m') => {
    if (candles.length < 230) return;
    const key = Math.floor(Date.now() / periodMsOf(tf));
    const cacheId = `${assetId}:${tf}`;
    const cached = backtestCacheRef.current.get(cacheId);
    if (cached && cached.key === key) {
      setBacktestInfo((prev) => ({ ...prev, [assetId]: cached.result }));
      return;
    }
    try {
      const result = backtestStrategy(ASSET_MAP[assetId], candles, { candles: 100, tf });
      backtestCacheRef.current.set(cacheId, { key, result });
      setBacktestInfo((prev) => ({ ...prev, [assetId]: result }));
      if (result.samples >= 10) {
        saveLayerStats(assetId, mergeLayerStats(loadLayerStats(assetId, tf), result.layerStats), tf);
      }
    } catch {
      // بک‌تست هرگز نباید جریان اصلی را بشکند
    }
    },
    []
  );

  /** اعتبارسنجی آماری Walk-Forward — غیرمسدودکننده، با کش هر کندل (v2.2.0) */
  const runWalkForwardForAsset = useCallback(async (assetId: AssetId, candles: Candle[], tf: SignalPeriod = '5m') => {
    if (candles.length < 230) return;
    const key = Math.floor(Date.now() / periodMsOf(tf));
    const cacheId = `${assetId}:${tf}`;
    const cached = wfCacheRef.current.get(cacheId);
    if (cached && cached.key === key) {
      setWfInfo((prev) => ({ ...prev, [assetId]: cached.result }));
      return;
    }
    setWfRunning(true);
    try {
      // نفس کوتاه به رندر — محاسبهٔ سنگین موتور، UI را فریز نکند
      await new Promise((r) => window.setTimeout(r, 30));
      const result = runWalkForwardBacktest(ASSET_MAP[assetId], candles, { lookback: 110 });
      if (result) {
        wfCacheRef.current.set(cacheId, { key, result });
        setWfInfo((prev) => ({ ...prev, [assetId]: result }));
      }
    } catch {
      // اعتبارسنجی هرگز نباید جریان اصلی را بشکند
    } finally {
      setWfRunning(false);
    }
  }, []);

  const syncTargetCandleEntries = useCallback((assetId: AssetId, candle: Candle, tf: SignalPeriod = '5m') => {
    const hasPendingToSync = signalsRef.current.some(
      (sig) =>
        sig.status === 'PENDING' &&
        sig.assetId === assetId &&
        (sig.tf ?? '5m') === tf &&
        sig.candleOpenTime > sig.issuedAt &&
        !syncedEntryIdsRef.current.has(sig.id) &&
        Math.abs(candle.time - sig.candleOpenTime) < 30_000
    );
    if (!hasPendingToSync) return;

    setSignals((prev) =>
      prev.map((sig) => {
        if (
          sig.status !== 'PENDING' ||
          sig.assetId !== assetId ||
          (sig.tf ?? '5m') !== tf ||
          sig.candleOpenTime <= sig.issuedAt ||
          syncedEntryIdsRef.current.has(sig.id) ||
          Math.abs(candle.time - sig.candleOpenTime) >= 30_000
        ) {
          return sig;
        }
        syncedEntryIdsRef.current.add(sig.id);
        return {
          ...sig,
          entryPrice: candle.open,
        };
      })
    );
  }, []);

  const analyzeAsset = useCallback(
    async (
      assetId: AssetId,
      isOfficialTrigger: boolean,
      showSpinner = false,
      autoRecord = true
    ) => {
      const asset = ASSET_MAP[assetId];
      if (showSpinner) {
        setLoading(true);
      }

      try {
        const feed = await fetchMarketCandles(asset);
        const analysisTf: SignalPeriod = '5m';
        candlesCacheRef.current[assetId] = feed.candles;
        sourceCacheRef.current[assetId] = feed.source;
        setCandlesByAsset((prev) => ({ ...prev, [assetId]: feed.candles }));

        // Cache all finalized historical bars (all except the currently forming last bar)
        for (let i = 0; i < feed.candles.length - 1; i++) {
          const c = feed.candles[i];
          closedKlinesRef.current[closedCandleKey(assetId, analysisTf, c.time)] = c;
        }

        const lastCandle = feed.candles[feed.candles.length - 1];
        if (lastCandle) {
          syncTargetCandleEntries(assetId, lastCandle, analysisTf);
        }

        const existingTicker = tickersRef.current[assetId];
        const hasFreshWsTick =
          existingTicker && Date.now() - existingTicker.updatedAt < 4500 && assetId !== 'EURUSD';

        if (!hasFreshWsTick) {
          setLiveCandles((prev) => ({ ...prev, [assetId]: lastCandle }));
          setTickers((prev) => {
            const prevTicker = prev[assetId];
            const prevPrice = prevTicker?.price ?? lastCandle.close;
            return {
              ...prev,
              [assetId]: {
                price: lastCandle.close,
                change24hPct: prevTicker?.change24hPct ?? 0,
                tickDirection:
                  lastCandle.close > prevPrice
                    ? 'up'
                    : lastCandle.close < prevPrice
                    ? 'down'
                    : prevTicker?.tickDirection ?? 'flat',
                updatedAt: Date.now(),
              },
            };
          });
        }

        const liveWsCandle = liveCandlesRef.current[assetId];
        const effectiveCandles =
          liveWsCandle &&
          lastCandle &&
          liveWsCandle.time === lastCandle.time &&
          assetId !== 'EURUSD'
            ? [...feed.candles.slice(0, -1), liveWsCandle]
            : feed.candles;

        // ---- کانتکست تصمیم: HTF، دفتر سفارشات، CVD، خبر، بیت‌کوین، ترمز، وزن پویا ----
        const [htf, depth] = await Promise.all([
          fetchHigherTimeframes(assetId),
          fetchDepthSnapshot(assetId),
        ]);
        // v2.3.0 — HTF برای نمایش چارت در تایم‌فریم‌های ۱m/۱۵m/۱h (رأی جهت در موتور مستقل از UI است)
        setHtfByAsset((prev) => ({ ...prev, [assetId]: htf }));
        const cvd = await fetchCvdSnapshot(assetId, asset.binanceSymbol);
        // v4.0.0 — خط لولهٔ ۱۲مرحله‌ای: کیفیت داده، رژیم، MTF، ساختار، ریسک، کالیبراسیون
        const outcome = decide(asset, {
          candles5m: effectiveCandles,
          source: feed.source,
          primaryTf: signalTfRef.current,
          candles1m: htf.candles1m,
          candles15m: htf.candles15m,
          candles1h: htf.candles1h,
          btcCandles: candlesCacheRef.current.BTCUSDT,
          depth: depth.available
            ? {
                available: true,
                source: depth.source,
                imbalance: depth.imbalance,
                sellWall: depth.sellWall,
                buyWall: depth.buyWall,
              }
            : { available: false },
          cvd,
          news: newsEventsRef.current,
          layerStats: loadLayerStats(assetId, signalTfRef.current),
          breakerOverride: breakerState(signalsRef.current, assetId, Date.now()),
          // v3.0.0 — مدار دقت: عدد اعلامی به برد واقعی (Walk-Forward + زنده) گره می‌خورد
          accuracy: buildAccuracyContext(
            wfCacheRef.current.get(`${assetId}:${signalTfRef.current}`)?.result ?? null,
            signalsRef.current,
            assetId,
            signalTfRef.current
          ),
          // v4.0.0
          entrySource: feed.source,
          isOfficial: isOfficialTrigger,
          calibrationModel: calibrationModelRef.current,
        }, isOfficialTrigger);
        setPredictions((prev) => ({ ...prev, [assetId]: outcome }));

        // بک‌تست + اعتبارسنجی Walk-Forward فقط برای دارایی انتخابی (غیرمسدودکننده)
        // v2.5.0 — در پریود ۱۵m، بک‌تست روی کندل‌های ۱۵m اجرا می‌شود
        if (assetId === selectedAssetRef.current) {
          const btCandles =
            signalTfRef.current === '15m' && htf.candles15m && htf.candles15m.length >= 230
              ? htf.candles15m
              : feed.candles;
          if (btCandles.length >= 230) {
            void runBacktestForAsset(assetId, btCandles, signalTfRef.current);
            void runWalkForwardForAsset(assetId, btCandles, signalTfRef.current);
          }
        }

        if (isOfficialTrigger && autoRecord && feed.source !== 'synthetic' && outcome.source !== 'synthetic') {
          setLastAutoTriggerAt(Date.now());
          if (outcome.direction === 'CALL' || outcome.direction === 'PUT') {
            recordSignalEntry(outcome, undefined, true);
          }
        }

        return outcome;
      } finally {
        if (showSpinner) {
          setLoading(false);
        }
      }
    },
    [recordSignalEntry, runBacktestForAsset, runWalkForwardForAsset, syncTargetCandleEntries]
  );

  const scanAllAssets = useCallback(
    async (isOfficialTrigger: boolean, forceAutoPick = false) => {
      setLoading(true);
      setScanningAll(true);
      const scannedMap: Partial<Record<AssetId, DecisionOutcome>> = {};
      // هدف کندل رسمی از لحظهٔ تریگر ثابت می‌شود (تریگر در ثانیهٔ ۰۵ — ورود دقیقاً روی کندل جدید)
      const officialTargetOpenTime =
        Math.ceil(Date.now() / periodMsOf(signalTfRef.current)) * periodMsOf(signalTfRef.current);

      try {
        // Prioritize active asset first so main chart hydrates immediately, then batch remaining assets
        const orderedAssets = [
          ASSET_MAP[selectedAssetRef.current],
          ...ASSETS.filter((a) => a.id !== selectedAssetRef.current),
        ];

        // v2.4.0 — ۴۰ دارایی: دستهٔ ۸تایی برای حفظ کوتاه‌بودن دیوار-ساعتِ اسکن رسمی 00:05
        // v2.8.0 — جداسازی خطای تک‌دارایی: شکست یک خوراک هرگز کل اسکن رسمی را نمی‌کشد
        // (قبلاً یک reject در Promise.all بقیهٔ دسته و موج‌های بعدی را حذف می‌کرد و
        //  رابط کاربری روی پیش‌بینی کهنه می‌ماند = «همیشه WAIT»)
        for (let i = 0; i < orderedAssets.length; i += 8) {
          const batch = orderedAssets.slice(i, i + 8);
          const results = await Promise.all(
            batch.map(async (asset) => {
              try {
                return await analyzeAsset(asset.id, isOfficialTrigger, false, false);
              } catch {
                return null; // داراییِ خطاخورده صرف‌نظر می‌شود؛ پیش‌بینی قبلی‌اش باقی می‌ماند
              }
            })
          );
          for (let j = 0; j < batch.length; j++) {
            if (results[j]) scannedMap[batch[j].id] = results[j]!;
          }
        }

        const bestSummary = selectBestOpportunity(scannedMap);
        // انتخاب خودکار بهترین فرصت — همیشه فعال (بدون کلید تکراری در UI)
        if (bestSummary) {
          setSelectedAssetId(bestSummary.best.assetId);
        }

        if (isOfficialTrigger) {
          setLastAutoTriggerAt(Date.now());
          const targetPred = bestSummary ? bestSummary.best : scannedMap[selectedAssetRef.current];
          if (targetPred && targetPred.source !== 'synthetic' && (targetPred.direction === 'CALL' || targetPred.direction === 'PUT')) {
            recordSignalEntry(targetPred, undefined, true, officialTargetOpenTime);
          }
        }
      } finally {
        setLoading(false);
        setScanningAll(false);
      }
    },
    [analyzeAsset, recordSignalEntry]
  );

  const settlePendingSignals = useCallback(async () => {
    if (settlingRef.current) return;
    const now = Date.now();
    // Wait 1.5s past candleCloseTime unless WebSocket already confirmed the bar closed
    const readyToSettle = signalsRef.current.filter((sig) => {
      if (sig.status !== 'PENDING') return false;
      const wsClosed = closedKlinesRef.current[closedCandleKey(sig.assetId, sig.tf ?? '5m', sig.candleOpenTime)];
      return Boolean(wsClosed) || now >= sig.candleCloseTime + 1500;
    });
    if (readyToSettle.length === 0) return;

    settlingRef.current = true;
    try {
      const feedKeys = Array.from(new Set(readyToSettle.map((s) => `${s.assetId}:${s.tf ?? '5m'}`)));
      const results = await Promise.all(
        feedKeys.map(async (feedKey) => {
          const [id, tf] = feedKey.split(':') as [AssetId, SignalPeriod];
          const asset = ASSET_MAP[id];
          if (!asset)
            return {
              id, tf,
              candles: [] as Candle[],
              source: undefined as MarketDataSource | undefined,
            };
          try {
            const feed = await fetchMarketCandles(asset, tf);
            for (let i = 0; i < feed.candles.length - 1; i++) {
              const c = feed.candles[i];
              closedKlinesRef.current[closedCandleKey(id, tf, c.time)] = c;
            }
            return { id, tf, candles: feed.candles, source: feed.source };
          } catch {
            return {
              id, tf,
              candles: [],
              source: undefined,
            };
          }
        })
      );

      const candleMap = new Map(results.map((r) => [`${r.id}:${r.tf}`, r.candles]));
      const sourceMap = new Map(results.map((r) => [`${r.id}:${r.tf}`, r.source]));

      // Fetch exact historical bar from Binance if a pending signal is outside the 220-bar window
      const exactFallbackMap = new Map<string, { candle: Candle; approximate: boolean }>();
      await Promise.all(
        readyToSettle.map(async (sig) => {
          const wsClosed = closedKlinesRef.current[closedCandleKey(sig.assetId, sig.tf ?? '5m', sig.candleOpenTime)];
          if (wsClosed) return;
          // v4.0.0 — تسویهٔ EURUSD هرگز با کندل بایننس (EURUSDT) انجام نمی‌شود؛ فقط منبع FX
          if (settlementPolicyFor(sig.assetId) === 'fx_required') return;
          const candles = candleMap.get(`${sig.assetId}:${sig.tf ?? '5m'}`) ?? [];
          const found = pickExactClosedCandle(
            candles,
            sig.candleOpenTime,
            sig.candleCloseTime,
            Date.now(),
            sig.tf ?? '5m'
          );
          if (!found) {
            const asset = ASSET_MAP[sig.assetId];
            if (asset && sig.assetId !== 'EURUSD') {
              const fetched = await fetchExactCandleByOpenTime(asset, sig.candleOpenTime, sig.tf ?? '5m');
              if (fetched) {
                closedKlinesRef.current[closedCandleKey(sig.assetId, sig.tf ?? '5m', sig.candleOpenTime)] = fetched;
              }
            }
          }
        })
      );

      setSignals((latest) =>
        latest.map((sig) => {
          if (sig.status !== 'PENDING') return sig;

          const currentNow = Date.now();

          // گارد سخت: هرگز قبل از بسته‌شدن واقعی کندل هدف تسویه نکن
          if (currentNow < sig.candleCloseTime) return sig;

          const wsClosed = closedKlinesRef.current[closedCandleKey(sig.assetId, sig.tf ?? '5m', sig.candleOpenTime)];
          const exactFallback = exactFallbackMap.get(sig.id);

          if (!wsClosed && !exactFallback && currentNow < sig.candleCloseTime + 1500) {
            return sig;
          }

          let settledCandle: Candle | undefined;
          let settleSource: MarketDataSource | undefined;
          let settleQuality: 'exact' | 'approximate' = 'exact';

          if (wsClosed) {
            // کندل بسته‌شده که مستقیماً از استریم WebSocket تایید شده است
            settledCandle = wsClosed;
            settleSource = 'binance_vision';
          } else if (exactFallback) {
            settledCandle = exactFallback.candle;
            settleSource = 'binance';
            settleQuality = exactFallback.approximate ? 'approximate' : 'exact';
          } else {
            const candles = candleMap.get(`${sig.assetId}:${sig.tf ?? '5m'}`) ?? [];
            const feedSource = sourceMap.get(`${sig.assetId}:${sig.tf ?? '5m'}`);

            // دادهٔ ساختگی هرگز نباید عدد تسویه تولید کند — سیگنال PENDING می‌ماند
            if (feedSource === 'synthetic') return sig;

            const exactClosed = pickExactClosedCandle(
              candles,
              sig.candleOpenTime,
              sig.candleCloseTime,
              currentNow,
              sig.tf ?? '5m'
            );
            if (exactClosed) {
              settledCandle = exactClosed;
              settleSource = feedSource;
              settleQuality = settleQualityForSource(sig.assetId, feedSource);
            } else if (currentNow >= sig.candleCloseTime + Math.max(APPROX_SETTLE_DELAY_MS, periodMsOf(sig.tf ?? '5m'))) {
              // آخرین راه پس از ۱۰ دقیقه: نزدیک‌ترین کندل از نظر زمان، همیشه با برچسب تقریبی
              const approx = pickApproximateCandle(candles, sig.candleOpenTime, sig.tf ?? '5m', currentNow);
              if (approx) {
                settledCandle = approx;
                settleSource = feedSource;
                settleQuality = 'approximate';
              }
            }
          }

          if (!settledCandle) return sig;

          // v4.0.0 — §8 مأموریت: تسویه فقط با منبع مجاز همان دارایی (EURUSD فقط FX؛
          // هرگز Binance) — در نبود منبع مجاز، PENDING می‌ماند (تصمیم صادقانه، نه تسویهٔ مبنای متفاوت)
          if (!isSettlementSourceAllowed(sig.assetId, settleSource)) return sig;

          let resolvedEntryPrice = sig.entryPrice;

          // If this was a next-candle signal, lock entryPrice to the exact candle open price
          if (sig.candleOpenTime > sig.issuedAt && !syncedEntryIdsRef.current.has(sig.id)) {
            resolvedEntryPrice = settledCandle.open;
            syncedEntryIdsRef.current.add(sig.id);
          }

          // داوری روی اعدادِ رُند‌شدهٔ نمایش‌دادنی تا جدول هرگز با وضعیت تناقض نداشته باشد
          const verdict = judgeSignal(
            sig.direction,
            resolvedEntryPrice,
            settledCandle.close,
            sig.decimals
          );

          return {
            ...sig,
            entryPrice: verdict.entryPrice,
            closePrice: verdict.closePrice,
            status: verdict.status,
            settleSource,
            settleQuality,
          };
        })
      );
    } finally {
      settlingRef.current = false;
    }
  }, []);

  // Live Binance Vision WebSocket Stream: updates live prices and forming candle OHLC
  useEffect(() => {
    const unsubscribe = subscribeBinanceKlineStream(
      ({ assetId, tf, candle, isClosed, latencyMs }) => {
        if (assetId === 'EURUSD' && sourceCacheRef.current.EURUSD === 'yahoo_fx') {
          return;
        }

        if (isClosed) {
          closedKlinesRef.current[closedCandleKey(assetId, tf, candle.time)] = candle;
          if (
            signalsRef.current.some(
              (sig) =>
                sig.status === 'PENDING' &&
                sig.assetId === assetId &&
                (sig.tf ?? '5m') === tf &&
                Math.abs(sig.candleOpenTime - candle.time) < 30_000
            )
          ) {
            settlePendingSignals();
          }
        }

        // تأخیر استریم زنده (< ۱۰۰ms هدف) — برای نمایش در Header
        if (typeof latencyMs === 'number') {
          const prev = streamLatencyRef.current;
          streamLatencyRef.current = prev === null ? latencyMs : Math.round(prev * 0.8 + latencyMs * 0.2);
        }

        syncTargetCandleEntries(assetId, candle, tf);
        if (tf === '5m') setLiveCandles((prev) => ({ ...prev, [assetId]: candle }));
        setTickers((prev) => {
          const prevTicker = prev[assetId];
          const prevPrice = prevTicker?.price ?? candle.close;
          const tickDirection =
            candle.close > prevPrice
              ? 'up'
              : candle.close < prevPrice
              ? 'down'
              : prevTicker?.tickDirection ?? 'flat';

          return {
            ...prev,
            [assetId]: {
              price: candle.close,
              change24hPct: prevTicker?.change24hPct ?? 0,
              tickDirection,
              updatedAt: Date.now(),
            },
          };
        });
      },
      (connected) => setWsConnected(connected)
    );

    return unsubscribe;
  }, [settlePendingSignals, syncTargetCandleEntries]);

  // Fast 3-second server ticker sync + continuous 2-second settlement monitor
  useEffect(() => {
    let active = true;

    const syncTickers = async () => {
      const serverTickers = await fetchLiveTickers();
      if (!active || Object.keys(serverTickers).length === 0) return;

      setTickers((prev) => {
        const next = { ...prev };
        for (const [id, info] of Object.entries(serverTickers)) {
          if (!info) continue;
          const assetId = id as AssetId;
          const prevSnap = prev[assetId];
          const prevPrice = prevSnap?.price ?? info.price;
          next[assetId] = {
            price: info.price,
            change24hPct: info.change24hPct,
            tickDirection:
              info.price > prevPrice
                ? 'up'
                : info.price < prevPrice
                ? 'down'
                : prevSnap?.tickDirection ?? 'flat',
            updatedAt: info.updatedAt,
          };
        }
        return next;
      });
    };

    syncTickers();
    settlePendingSignals();

    const tickerTimer = window.setInterval(syncTickers, 3000);
    const settleTimer = window.setInterval(() => {
      settlePendingSignals();
    }, 2000);

    return () => {
      active = false;
      window.clearInterval(tickerTimer);
      window.clearInterval(settleTimer);
    };
  }, [settlePendingSignals]);

  // Initial scan of all 5 assets on mount + sync ابری تاریخچه و تقویم اقتصادی
  useEffect(() => {
    scanAllAssets(false);

    let alive = true;
    void (async () => {
      // v2.9.0 — رکوردهای کهن‌تر از آخرین پاک‌سازی عمدی کاربر هرگز hydrate نمی‌شوند
      const clearedAt = getHistoryClearedAt();
      const server = (await fetchServerSignals(100)).filter((r) => r.issuedAt > clearedAt);
      if (!alive || server.length === 0) return;
      // رکورد تسویه‌شدهٔ سرور همیشه بر PENDING محلی می‌چربد (mergeRecords)
      setSignals((prev) => mergeRecords(prev, server));
      setServerStats(await fetchServerStats());
    })();

    void fetchNewsEvents().then((events) => {
      if (!alive) return;
      newsEventsRef.current = events;
      setNewsEvents(events);
    });

    // v4.0.0 — مدل کالیبراسیون فعال (احتمال واقعی فقط از دادهٔ تسویه‌شدهٔ سرور)
    void (async () => {
      try {
        const res = await fetch('/api/calibration', { signal: AbortSignal.timeout(8000) });
        if (!res.ok) return;
        const payload = (await res.json()) as { available?: boolean; model?: CalibrationModel | null };
        if (alive && payload.available && payload.model) {
          calibrationModelRef.current = payload.model;
        }
      } catch {
        // بدون مدل کالیبراسیون، عدد اعلامی با یادداشت «کالیبراسیون غیرفعال» نمایش داده می‌شود
      }
    })();

    return () => {
      alive = false;
    };
  }, [scanAllAssets]);

  // حلقهٔ نوسازی: تأخیر استریم + خبر/آمار سروری هر ۵ دقیقه (دقت ۱ ثانیه)
  // v2.3.0 — بازاسکن دستی/دورهای حذف شد: موتور در باز شدن هر کندل ۵m و تریگر رسمی 00:05 به‌طور خودکار اسکن می‌کند
  useEffect(() => {
    let newsTick = 0;
    const handleTimers = () => {
      // نمایش تأخیر استریم (EMA در ref → flush هر ثانیه)
      if (streamLatencyRef.current !== null) {
        setStreamLatencyMs(streamLatencyRef.current);
      }

      // نوسازی تقویم اقتصادی و آمار سروری هر ۵ دقیقه
      newsTick += 1;
      if (newsTick % 300 === 0) {
        void fetchNewsEvents().then((events) => {
          newsEventsRef.current = events;
          setNewsEvents(events);
        });
        void fetchServerStats().then(setServerStats);
      }
    };

    const timerTimer = window.setInterval(handleTimers, 1000);
    return () => window.clearInterval(timerTimer);
  }, []);

  // Atomic 5-minute clock loop (250ms precision)
  useEffect(() => {
    const tick = () => {
      const current = Date.now();
      setNowMs(current);
      const pMs = periodMsOf(signalTfRef.current);
      const rem = getRemainingSeconds(current, pMs);
      setRemainingSeconds(rem);
      remainingSecRef.current = rem;

      const remMins = Math.floor(rem / 60);
      const secs = rem % 60;
      const currentBucket = Math.floor(current / FIVE_MINUTES_MS);
      const currentPeriodBucket = Math.floor(current / pMs);

      if (secs % 30 === 0) {
        setSessionState(getSessionStatus(new Date(current)));
      }

      // Auto-trigger engine strictly at remMins === 0 && secs === 5 (ورود دقیقاً روی کندل جدید)
      // v2.5.0 — در پریود ۱۵m، تریگر رسمی در ثانیهٔ ۰۵ِ کندل ۱۵ دقیقه‌ای رخ می‌دهد
      if (remMins === 0 && secs === 5 && triggeredBucketRef.current !== currentPeriodBucket) {
        triggeredBucketRef.current = currentPeriodBucket;
        scanAllAssets(true);
      }

      // Immediately settle any PENDING signal whose candleCloseTime has arrived
      if (
        signalsRef.current.some(
          (sig) => sig.status === 'PENDING' && current >= sig.candleCloseTime
        )
      ) {
        settlePendingSignals();
      }

      // When a new 5m candle opens: settle expired PENDING signals & refresh locked candle analysis
      if (currentBucket !== lastOpenedBucketRef.current) {
        lastOpenedBucketRef.current = currentBucket;
        window.setTimeout(() => {
          settlePendingSignals();
          scanAllAssets(false);
          // بک‌تست و Walk-Forward تازهٔ دارایی انتخابی روی کندل بسته‌شدهٔ جدید
          const sel = selectedAssetRef.current;
          const htfSel = htfByAsset[sel];
          const btCandles =
            signalTfRef.current === '15m' && htfSel?.candles15m && htfSel.candles15m.length >= 230
              ? htfSel.candles15m
              : candlesCacheRef.current[sel];
          if (btCandles && btCandles.length >= 230) {
            void runBacktestForAsset(sel, btCandles, signalTfRef.current);
            void runWalkForwardForAsset(sel, btCandles, signalTfRef.current);
          }
        }, 1200);
      }
    };

    tick();
    const timer = window.setInterval(tick, 250);
    return () => window.clearInterval(timer);
  }, [htfByAsset, runBacktestForAsset, scanAllAssets, settlePendingSignals]);

  const handleManualSettleSignal = useCallback((signalId: string) => {
    const now = Date.now();
    setSignals((prev) =>
      prev.map((sig) => {
        if (sig.id !== signalId || sig.status !== 'PENDING') return sig;

        // دقت: تسویهٔ دستی فقط پس از بسته‌شدن واقعی کندل و فقط با کندل دقیق هدف مجاز است
        if (now < sig.candleCloseTime) return sig;

        const tf = sig.tf ?? '5m';
        const wsClosed = closedKlinesRef.current[closedCandleKey(sig.assetId, tf, sig.candleOpenTime)];
        // ۱۵m هرگز از کش ۵m استفاده نمی‌کند؛ تسویهٔ دستی فقط با استریم همان تایم‌فریم.
        const exactClosed = wsClosed ?? (tf === '5m'
          ? pickExactClosedCandle(
              candlesCacheRef.current[sig.assetId] ?? [],
              sig.candleOpenTime,
              sig.candleCloseTime,
              now,
              '5m'
            )
          : undefined);
        const settleSource = wsClosed ? 'binance_vision' : sourceCacheRef.current[sig.assetId];
        if (!exactClosed || settleSource === 'synthetic') return sig; // داده نامعتبر/مصنوعی هرگز مبنای تسویه نیست

        let resolvedEntry = sig.entryPrice;
        if (sig.candleOpenTime > sig.issuedAt && !syncedEntryIdsRef.current.has(sig.id)) {
          resolvedEntry = exactClosed.open;
          syncedEntryIdsRef.current.add(sig.id);
        }

        const verdict = judgeSignal(sig.direction, resolvedEntry, exactClosed.close, sig.decimals);
        return {
          ...sig,
          entryPrice: verdict.entryPrice,
          closePrice: verdict.closePrice,
          status: verdict.status,
          settleSource,
          settleQuality: settleQualityForSource(sig.assetId, settleSource),
        };
      })
    );
  }, []);

  const { winRate, settledCount } = useMemo(() => {
    const settled = signals.filter((s) => s.status === 'WIN' || s.status === 'LOSS');
    if (settled.length === 0) return { winRate: null, settledCount: 0 };
    const wins = settled.filter((s) => s.status === 'WIN').length;
    return {
      winRate: (wins / settled.length) * 100,
      settledCount: settled.length,
    };
  }, [signals]);

  const handleToggleSound = () => {
    setSoundEnabled((prev) => {
      const next = !prev;
      if (next) unlockAudioContext();
      return next;
    });
  };

  const bestOpportunity = useMemo(() => selectBestOpportunity(predictions), [predictions]);
  const bestAsset = bestOpportunity ? ASSET_MAP[bestOpportunity.best.assetId] : null;
  const activePrediction = predictions[selectedAssetId] ?? null;
  const activeBacktest = backtestInfo[selectedAssetId];
  const activeBreaker = breakerState(signals, selectedAssetId, nowMs);
  const activeCandles = candlesByAsset[selectedAssetId] ?? [];
  const activeLivePrice = tickers[selectedAssetId]?.price;
  const activeLiveCandle = liveCandles[selectedAssetId];
  const otcWeekend = isOtcWeekend(nowMs);
  const cloudAvailable = serverSyncStatus().available;
  const activePeriodMs = periodMsOf(signalTf);
  const showOtcBanner = otcWeekend && otcDismissedDay !== dayKeyOf(nowMs);

  /** تغییر پریود سیگنال — تحلیل تازهٔ دارایی فعال روی پریود جدید (v2.5.0) */
  const handleSignalTfChange = (tf: SignalPeriod) => {
    if (tf === signalTf) return;
    unlockAudioContext();
    setSignalTf(tf);
    void analyzeAsset(selectedAssetRef.current, false, true);
  };

  return (
    <div className="min-h-screen bg-[#090D16] text-slate-100">
      {/* v2.11.0 — بنر تب کهنه: با یک کلیک کاربر به نسخهٔ تازه می‌رود */}
      {staleVersion && (
        <div className="fixed inset-x-0 top-0 z-[60] flex flex-wrap items-center justify-center gap-3 bg-amber-400 px-4 py-2 text-slate-900 shadow-lg">
          <span className="text-xs font-bold">
            نسخهٔ جدید منتشر شده است — ویژگی‌های تازه با بارگذاری مجدد فعال می‌شوند
          </span>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="rounded-md bg-slate-900 px-3 py-1 text-xs font-bold text-amber-300 transition-colors hover:bg-slate-800"
          >
            بارگذاری مجدد
          </button>
        </div>
      )}
      <Header
        sessionName={sessionState.sessionName}
        isOptimalSession={sessionState.isOptimal}
        winRate={winRate}
        settledCount={settledCount}
        soundEnabled={soundEnabled}
        wsConnected={wsConnected}
        streamLatencyMs={streamLatencyMs}
        cloudAvailable={cloudAvailable}
        serverWinRate={serverStats?.winRate ?? null}
        serverSettled={serverStats?.settled ?? 0}
        onToggleSound={handleToggleSound}
      />

      <main className="mx-auto max-w-[1440px] space-y-[13px] px-4 py-[21px] sm:px-6">
        {/* v2.5.0 — نوار فرمان یکپارچه: دارایی + پریود سیگنال + هشدارهای قابل حذف + اسکن، در یک راستا */}
        <div className="flex flex-wrap items-center gap-[13px]">
          <AssetTabs
            selectedAssetId={selectedAssetId}
            recommendedAssetId={bestOpportunity?.best.assetId}
            onSelectAsset={(id) => {
              unlockAudioContext();
              setSelectedAssetId(id);
            }}
          />

          {/* پریود سیگنال — موتور روی کندل ۵m یا ۱۵m تصمیم می‌گیرد */}
          <div
            role="group"
            aria-label="انتخاب پریود سیگنال"
            className="flex h-10 items-center rounded-xl border border-[#1E293B] bg-[#111827]/80 p-1"
          >
            {(['5m', '15m'] as SignalPeriod[]).map((tf) => (
              <button
                key={tf}
                type="button"
                onClick={() => handleSignalTfChange(tf)}
                aria-pressed={signalTf === tf}
                title={
                  tf === '15m'
                    ? 'سیگنال روی کندل ۱۵ دقیقه‌ای — اسکن، گیت‌ها و تسویه همگی ۱۵m'
                    : 'سیگنال روی کندل ۵ دقیقه‌ای (پیش‌فرض)'
                }
                className={`inline-flex h-8 items-center rounded-lg px-3 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 ${
                  signalTf === tf
                    ? tf === '15m'
                      ? 'bg-sky-500/15 text-sky-300'
                      : 'bg-emerald-500/15 text-emerald-300'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {tf === '15m' ? '۱۵m' : '۵m'}
              </button>
            ))}
          </div>

          {/* هشدار OTC — قابل حذف برای امروز (درخواست کاربر) */}
          {showOtcBanner && (
            <div className="flex min-w-0 flex-1 items-center gap-2 rounded-xl border border-rose-500/50 bg-rose-950/25 px-3 py-1.5 text-[11px] font-medium text-rose-300">
              <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
              <span
                className="min-w-0 flex-1 truncate"
                title="بازار OTC — ریسک دستکاری بالا. آخر هفته قیمتهای بروکرها هماهنگ با بازار جهانی نیستند؛ مدیریت ریسک سختگیرانه‌تر لازم است."
              >
                بازار OTC — ریسک دستکاری بالا؛ مدیریت ریسک سختگیرانه‌تر لازم است.
              </span>
              <button
                type="button"
                onClick={() => {
                  const key = dayKeyOf(Date.now());
                  setOtcDismissedDay(key);
                  try {
                    localStorage.setItem(STORAGE_OTC_KEY, key);
                  } catch {
                    // Ignore
                  }
                }}
                aria-label="حذف هشدار OTC برای امروز"
                title="حذف برای امروز"
                className="shrink-0 rounded-md p-1 text-rose-400 transition-colors hover:bg-rose-500/15 hover:text-rose-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-400"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          )}

          {/* ترمز اضطراری — چیپ هم‌راستا */}
          {activeBreaker.active && activeBreaker.untilMs && (
            <div className="flex items-center gap-2 rounded-xl border border-amber-500/50 bg-amber-950/20 px-3 py-1.5 text-[11px] font-medium text-amber-300">
              <ShieldAlert className="h-3.5 w-3.5 shrink-0 animate-pulse" />
              <span className="tabular-nums">
                {activeAsset.shortLabel}: {faDigits(activeBreaker.losses)} باخت متوالی — توقف تا{' '}
                {new Date(activeBreaker.untilMs).toLocaleTimeString('fa-IR', {
                  hour: '2-digit',
                  minute: '2-digit',
                })}
              </span>
            </div>
          )}

          <div className="mr-auto flex items-center gap-2">
            {/* اسکن هوشمند — نتیجهٔ بهترین گزینه در همان دکمهٔ دیده می‌شود */}
            <button
              type="button"
              onClick={() => {
                unlockAudioContext();
                scanAllAssets(false, true);
              }}
              disabled={scanningAll}
              title="اسکن همهٔ بازارها و انتخاب خودکار بهترین فرصت — جهت تایم‌فریم‌ها و تأثیر خبر در امتیاز هر دارایی لحاظ می‌شود"
              className={`inline-flex h-10 items-center gap-2 rounded-xl border px-3.5 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 disabled:opacity-60 ${
                bestOpportunity && bestOpportunity.best.direction === 'CALL'
                  ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300 hover:bg-emerald-500/15'
                  : bestOpportunity && bestOpportunity.best.direction === 'PUT'
                  ? 'border-rose-500/40 bg-rose-500/10 text-rose-300 hover:bg-rose-500/15'
                  : 'border-[#1E293B] bg-[#111827]/80 text-slate-200 hover:border-slate-700'
              }`}
            >
              <Radar className={`h-3.5 w-3.5 text-emerald-400 ${scanningAll ? 'animate-spin' : ''}`} />
              <span>{scanningAll ? 'در حال اسکن…' : 'اسکن هوشمند'}</span>
              {!scanningAll && bestOpportunity && bestAsset && (
                <>
                  <span className="text-slate-600" aria-hidden="true">·</span>
                  <span className="text-slate-400">بهترین:</span>
                  <span className="font-semibold text-slate-100">{bestAsset.shortLabel}</span>
                  {bestOpportunity.best.direction === 'CALL' && (
                    <TrendingUp className="h-3.5 w-3.5 text-emerald-400" />
                  )}
                  {bestOpportunity.best.direction === 'PUT' && (
                    <TrendingDown className="h-3.5 w-3.5 text-rose-400" />
                  )}
                  <span className="font-bold tabular-nums text-slate-100">
                    {faDigits(bestOpportunity.best.confidence)}٪
                  </span>
                </>
              )}
            </button>
          </div>
        </div>

        {/* v2.7.0 — رادار فرصت‌های فعال: پاسخ «چرا فقط WAIT؟» — فرصت‌های CALL/PUT کل بازار اینجا دیده می‌شوند */}
        <OpportunityRadar
          predictions={predictions}
          selectedAssetId={selectedAssetId}
          scanningAll={scanningAll}
          onSelectAsset={(id) => {
            unlockAudioContext();
            setSelectedAssetId(id);
          }}
        />

        {/* Main Split Workspace — نسبت طلایی ۶۱٫۸/۳۸٫۲ (v2.5.0): Right Chart (first in RTL), Left Timer + Signal Card */}
        <div className="grid grid-cols-1 gap-[13px] lg:grid-cols-[61.8fr_38.2fr] lg:items-stretch">
          <TradingViewChart
            asset={activeAsset}
            candles={activeCandles}
            liveCandle={activeLiveCandle}
            prediction={activePrediction}
            remainingSeconds={remainingSeconds}
            htf={htfByAsset[selectedAssetId]}
            signalPeriodMs={activePeriodMs}
          />

          <div className="flex flex-col gap-[13px]">
            <CountdownTimer
              remainingSeconds={remainingSeconds}
              lastAutoTriggerAt={lastAutoTriggerAt}
              periodMs={activePeriodMs}
            />
            {/* v2.3.0 — پنل نمایش تایم‌فریم‌ها از صفحه حذف شد؛ جهت هر تایم‌فریم همچنان در موتور تصمیم لحاظ می‌شود (گیت timer-direction) */}
            <SignalCard
              asset={activeAsset}
              prediction={activePrediction}
              livePrice={activeLivePrice}
              liveCandle={activeLiveCandle}
              loading={loading}
              backtest={activeBacktest}
              signalTf={signalTf}
              onManualAnalyze={() => {
                unlockAudioContext();
                analyzeAsset(selectedAssetId, false, true);
              }}
              onRecordSignal={(pred) => {
                unlockAudioContext();
                recordSignalEntry(pred, activeLivePrice, false);
              }}
            />
          </div>
        </div>

        {/* اعتبارسنجی آماری Walk-Forward + تأثیر اخبار — جمع‌شونده، پیش‌فرض بسته */}
        <AccuracyPanel
          asset={activeAsset}
          wf={wfInfo[selectedAssetId] ?? null}
          wfRunning={wfRunning}
          newsEvents={newsEvents}
          nowMs={nowMs}
          signals={signals}
          onRun={() => {
            unlockAudioContext();
            runWalkForwardForAsset(selectedAssetId, candlesByAsset[selectedAssetId] ?? [], signalTfRef.current);
          }}
        />

        {/* v4.0.0 — ماژول‌های تحلیلی جدید: هوش بازار · کیفیت داده · ریسک · آزمایشگاه استراتژی (حفظ ظاهر فعلی) */}
        <QuantSuite
          prediction={activePrediction as DecisionOutput | undefined}
          signals={signals}
          nowMs={nowMs}
          serverStats={serverStats}
        />

        <SignalHistoryTable
          signals={signals}
          nowMs={nowMs}
          onClearHistory={() => {
            const adminToken = window.prompt('برای پاک‌سازی تاریخچه مشترک، توکن SIGNALS_ADMIN_TOKEN را وارد کنید:');
            if (!adminToken) return;
            cancelPendingPush();
            void (async () => {
              const cleared = await clearServerSignals(adminToken);
              if (!cleared) {
                window.alert('پاک‌سازی سرور انجام نشد؛ توکن یا دسترسی را بررسی کنید. تاریخچه محلی حفظ شد.');
                return;
              }
              setSignals([]);
              setServerStats(await fetchServerStats());
            })();
          }}
          onManualSettle={handleManualSettleSignal}
        />
      </main>
    </div>
  );
}
