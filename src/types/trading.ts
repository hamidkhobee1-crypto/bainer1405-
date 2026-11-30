export type AssetId =
  | 'BTCUSDT'
  | 'ETHUSDT'
  | 'SOLUSDT'
  | 'BNBUSDT'
  | 'XRPUSDT'
  | 'ADAUSDT'
  | 'DOGEUSDT'
  | 'AVAXUSDT'
  | 'TRXUSDT'
  | 'TONUSDT'
  | 'DOTUSDT'
  | 'LINKUSDT'
  | 'SUIUSDT'
  | 'LTCUSDT'
  | 'BCHUSDT'
  | 'NEARUSDT'
  | 'UNIUSDT'
  | 'APTUSDT'
  // v2.4.0 — ۲۰ ارز دیجیتال اضافه (مجموع ۳۸ جفت‌ارز کریپتو + طلا + یورو/دلار)
  | 'ATOMUSDT'
  | 'ETCUSDT'
  | 'FILUSDT'
  | 'XLMUSDT'
  | 'HBARUSDT'
  | 'ICPUSDT'
  | 'ARBUSDT'
  | 'OPUSDT'
  | 'INJUSDT'
  | 'SEIUSDT'
  | 'AAVEUSDT'
  | 'SHIBUSDT'
  | 'PEPEUSDT'
  | 'WIFUSDT'
  | 'BONKUSDT'
  | 'GALAUSDT'
  | 'SANDUSDT'
  | 'MANAUSDT'
  | 'XTZUSDT'
  | 'VETUSDT'
  | 'PAXGUSDT'
  | 'EURUSD'
  // v2.7.0 — ۲۰ ارز دیجیتال اضاف (مجموع ۵۸ جفت‌ارز کریپتو + طلا + یورو/دلار) — درخواست کاربر برای افزایش شانس یافتن سیگنال
  | 'TIAUSDT'
  | 'JUPUSDT'
  | 'PYTHUSDT'
  | 'STXUSDT'
  | 'IMXUSDT'
  | 'FETUSDT'
  | 'WLDUSDT'
  | 'ENAUSDT'
  | 'LDOUSDT'
  | 'TAOUSDT'
  | 'RUNEUSDT'
  | 'EGLDUSDT'
  | 'FLOWUSDT'
  | 'ALGOUSDT'
  | 'GRTUSDT'
  | 'CRVUSDT'
  | 'CHZUSDT'
  | 'FLOKIUSDT'
  | 'CAKEUSDT'
  | 'STRKUSDT';

export interface AssetConfig {
  id: AssetId;
  label: string;
  shortLabel: string;
  binanceSymbol: string;
  ccFsym: string;
  ccTsym: string;
  tvSymbol: string;
  decimals: number;
  basePrice: number;
  volatility: number;
}

export interface Candle {
  time: number; // Unix timestamp in ms (open time of 5m candle)
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export type MarketDataSource =
  | 'binance_ws'
  | 'binance_vision'
  | 'binance'
  | 'okx'
  | 'bybit'
  | 'yahoo_fx'
  | 'cryptocompare'
  /** v4.0.0 — منبع FX معتبر (مثلاً TwelveData با secret سمت worker) — مرجع رسمی EURUSD */
  | 'fx_provider'
  | 'synthetic';

export interface MarketFeedResult {
  candles: Candle[];
  source: MarketDataSource;
  fetchedAt: number;
}

export interface TickerSnapshot {
  price: number;
  change24hPct: number;
  tickDirection: 'up' | 'down' | 'flat';
  updatedAt: number;
}

export type SignalDirection = 'CALL' | 'PUT' | 'WAIT';

export type LayerSentiment = 'bullish' | 'bearish' | 'neutral' | 'warning';

export interface QuantLayerResult {
  id: string;
  index: number;
  name: string;
  metricLabel: string;
  metricValue: string;
  sentiment: LayerSentiment;
  summary: string;
  pointsCall: number;
  pointsPut: number;
}

export interface QuantPrediction {
  assetId: AssetId;
  direction: SignalDirection;
  confidence: number; // Strictly 50..86
  entryPrice: number;
  latestCandle: Candle;
  callScore: number;
  putScore: number;
  reasons: string[];
  layers: QuantLayerResult[];
  sessionName: string;
  isOptimalSession: boolean;
  volatilityBlocked: boolean;
  source: MarketDataSource;
  evaluatedAt: number;
  isOfficialTrigger: boolean;
  /** v2.7.0 — شفافیت WAIT: شکاف واقعی تا صدور سیگنال، برای رادار فرصت‌ها و کارت سیگنال */
  thresholdInfo?: ThresholdInfo;
}

/** v2.7.0 — تفکیک عامل‌های WAIT (شم شفاف به‌جای WAIT مبهم) */
export interface ThresholdInfo {
  /** جهت پیشنهادی قبل از آستانه‌گذاری نهایی */
  proposedDirection: SignalDirection;
  /** اگر یک از بلوک‌های سخت فعال بود */
  hardBlocked: boolean;
  confidence: number;
  minConfRequired: number;
  /** آستانهٔ مؤثر بعد از سربار نوسان (سقف ۸۶) */
  effectiveThreshold: number;
  alignedLayers: number;
  minLayersRequired: number;
  scoreDiff: number;
  minEdgeRequired: number;
  /** v2.7.0 — نوع بلوک سخت فعال (برای رادار و تشخیص داده‌محور) */
  hardBlockKind?: string;
}

export type SignalStatus = 'PENDING' | 'WIN' | 'LOSS' | 'TIE';

/** کیفیت تسویه: exact = کندل دقیق هدف، approximate = نزدیک‌ترین کندل با برچسب */
export type SettleQuality = 'exact' | 'approximate';

/** پریود سیگنال — v2.5.0: کندل ۵ دقیقه‌ای یا ۱۵ دقیقه‌ای */
export type SignalPeriod = '5m' | '15m';

export interface SignalRecord {
  id: string;
  issuedAt: number;
  candleOpenTime: number; // The target 5m candle open time being predicted
  candleCloseTime: number; // When the target 5m candle closes and settles
  assetId: AssetId;
  assetLabel: string;
  direction: 'CALL' | 'PUT';
  confidence: number;
  entryPrice: number;
  /** قیمت نمایش‌داده‌شده در لحظهٔ صدور سیگنال (برای ممیزی؛ قبل از قفل شدن به open کندل هدف) */
  entryQuote?: number;
  closePrice?: number;
  status: SignalStatus;
  reasons: string[];
  decimals: number;
  /** منبع داده‌ای که این سیگنال با آن تسویه شده است */
  settleSource?: MarketDataSource;
  /** کیفیت تسویه؛ approximate باید در جدول با برچسب «تسویه تقریبی» نمایش داده شود */
  settleQuality?: SettleQuality;
  /** پریود سیگنال (v2.5.0) — ناموجود = ۵m برای سازگاری با رکوردهای قدیمی */
  tf?: SignalPeriod;
  // ---- v4.0.0 — الزامات §15 مأموریت (همه اختیاری برای سازگاری رکوردهای قدیمی) ----
  /** منبع دادهٔ ورود سیگنال */
  entrySource?: string;
  /** نسخهٔ استراتژی صادرکننده (مثل quant-oracle-v4.0.0) */
  strategyVersion?: string;
  /** نسخهٔ موتور تصمیم */
  decisionVersion?: string;
  /** نسخهٔ جدول وزن‌ها */
  weightsVersion?: string;
  /** نسخهٔ مدل کالیبراسیون */
  modelVersion?: string;
  /** احتمال کالیبره‌شدهٔ موفقیت (0..100) — فقط با کالیبراسیون معنادار است */
  calibratedProbability?: number;
  /** رژیم بازار در لحظهٔ صدور */
  marketRegime?: string;
  /** ردهٔ نهایی تصمیم v4 */
  finalTier?: 'STRONG_CALL' | 'CALL' | 'WAIT' | 'PUT' | 'STRONG_PUT' | 'BLOCKED';
  /** کیفیت داده در لحظهٔ صدور */
  dataQualityScore?: number;
}
