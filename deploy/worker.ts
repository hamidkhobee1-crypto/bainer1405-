/**
 * Cloudflare Worker — پورت API سرور (server.ts) برای Workers + Assets — v3.0.0
 *
 * مسیرها:
 *   GET  /api/health                       سلامت + نسخه (+ Turso available)
 *   GET  /api/klines/:assetId?tf=1m|5m|15m|1h کندل‌ها (بایننس→OKX→Bybit)
 *   GET  /api/tickers                      تیکرهای زنده
 *   GET  /api/depth?asset=...              دفتر سفارشات + عدم تعادل ±۲٪ + دیوارها
 *   GET  /api/news                         تقویم اقتصادی (آینهٔ GitHub + کش edge + پشتیبان Turso)
 *   GET  /api/signals?limit=100            تاریخچهٔ سروری (Turso)
 *   POST /api/signals                      upsert دسته‌ای تاریخچه (Turso)
 *   GET  /api/stats                        آمار برد/باخت واقعی سروری (Turso)
 *
 * Turso کاملاً اختیاری است: اگر secrets ست نشده باشند، مسیرهای DB با
 * {"available": false} پاسخ می‌دهند و کلاینت فقط localStorage دارد.
 */

import { createTursoClient, type Env } from './turso';
import { NEWS_SOURCES, normalizeFfEvents, highImpactEvents, type WireEvent } from './newsfeed';
import { APP_VERSION } from '../src/version';
import { fitCalibration, type CalibrationModel, type CalibrationSample } from '../src/engine/calibration';
import { computeMonitoring } from '../src/engine/monitoring';
import { runWalkForwardBacktest } from '../src/engine/walkforward';
import { judgeSignal } from '../src/engine/settlement';

interface ExecutionContext {
  waitUntil(promise: Promise<unknown>): void;
}

type Handler = {
  fetch(request: Request, env: Env, ctx: ExecutionContext): Response | Promise<Response>;
};

const BINANCE_SYMBOLS: Record<string, string> = {
  BTCUSDT: 'BTCUSDT',
  ETHUSDT: 'ETHUSDT',
  SOLUSDT: 'SOLUSDT',
  BNBUSDT: 'BNBUSDT',
  XRPUSDT: 'XRPUSDT',
  ADAUSDT: 'ADAUSDT',
  DOGEUSDT: 'DOGEUSDT',
  AVAXUSDT: 'AVAXUSDT',
  TRXUSDT: 'TRXUSDT',
  TONUSDT: 'TONUSDT',
  DOTUSDT: 'DOTUSDT',
  LINKUSDT: 'LINKUSDT',
  SUIUSDT: 'SUIUSDT',
  LTCUSDT: 'LTCUSDT',
  BCHUSDT: 'BCHUSDT',
  NEARUSDT: 'NEARUSDT',
  UNIUSDT: 'UNIUSDT',
  APTUSDT: 'APTUSDT',
  // v2.4.0 — ۲۰ ارز دیجیتال جدید (سنگ‌زنی کامل با constants/assets.ts) · v2.5.0 — پریود ۱۵m در مسیر /api/klines
  ATOMUSDT: 'ATOMUSDT',
  ETCUSDT: 'ETCUSDT',
  FILUSDT: 'FILUSDT',
  XLMUSDT: 'XLMUSDT',
  HBARUSDT: 'HBARUSDT',
  ICPUSDT: 'ICPUSDT',
  ARBUSDT: 'ARBUSDT',
  OPUSDT: 'OPUSDT',
  INJUSDT: 'INJUSDT',
  SEIUSDT: 'SEIUSDT',
  AAVEUSDT: 'AAVEUSDT',
  SHIBUSDT: 'SHIBUSDT',
  PEPEUSDT: 'PEPEUSDT',
  WIFUSDT: 'WIFUSDT',
  BONKUSDT: 'BONKUSDT',
  GALAUSDT: 'GALAUSDT',
  SANDUSDT: 'SANDUSDT',
  MANAUSDT: 'MANAUSDT',
  XTZUSDT: 'XTZUSDT',
  VETUSDT: 'VETUSDT',
  PAXGUSDT: 'PAXGUSDT',
  EURUSD: 'EURUSDT',
  // v2.7.0 — ۲۰ ارز دیجیتال اضاف (مجموع ۶۰ دارایی)
  TIAUSDT: 'TIAUSDT',
  JUPUSDT: 'JUPUSDT',
  PYTHUSDT: 'PYTHUSDT',
  STXUSDT: 'STXUSDT',
  IMXUSDT: 'IMXUSDT',
  FETUSDT: 'FETUSDT',
  WLDUSDT: 'WLDUSDT',
  ENAUSDT: 'ENAUSDT',
  LDOUSDT: 'LDOUSDT',
  TAOUSDT: 'TAOUSDT',
  RUNEUSDT: 'RUNEUSDT',
  EGLDUSDT: 'EGLDUSDT',
  FLOWUSDT: 'FLOWUSDT',
  ALGOUSDT: 'ALGOUSDT',
  GRTUSDT: 'GRTUSDT',
  CRVUSDT: 'CRVUSDT',
  CHZUSDT: 'CHZUSDT',
  FLOKIUSDT: 'FLOKIUSDT',
  CAKEUSDT: 'CAKEUSDT',
  STRKUSDT: 'STRKUSDT',
};

/** نگاشت tf به پارامترهای هر منبع */
const TF_MAP: Record<string, { binance: string; okx: string; bybit: string; ms: number }> = {
  '1m': { binance: '1m', okx: '1m', bybit: '1', ms: 60_000 },
  '5m': { binance: '5m', okx: '5m', bybit: '5', ms: 300_000 },
  '15m': { binance: '15m', okx: '15m', bybit: '15', ms: 900_000 },
  '1h': { binance: '1h', okx: '1H', bybit: '60', ms: 3_600_000 },
};

interface Candle {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'access-control-allow-origin': '*',
      'cache-control': 'no-store',
    },
  });
}

const CORS_HEADERS: Record<string, string> = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'GET,POST,DELETE,OPTIONS',
  'access-control-allow-headers': 'Content-Type, X-Admin-Token',
};

// ---------------------------------------------------------------------------
// v4.0.0 — امنیت §16: allowlist مبدأ برای متدهای تغییردهنده + rate limit + ممیزی
// ---------------------------------------------------------------------------
const CANONICAL_ORIGIN = 'https://bainri-apshn-koi-2.hamid-khobee1.workers.dev';

export function originAllowed(request: Request): boolean {
  const origin = request.headers.get('origin');
  if (!origin) return true; // کلاینت غیرمرورگری — با rate limit کنترل می‌شود
  const host = new URL(request.url).origin;
  return origin === host || origin === CANONICAL_ORIGIN;
}

function corsFor(request: Request): Record<string, string> {
  const origin = request.headers.get('origin');
  const allow = origin && originAllowed(request) ? origin : CANONICAL_ORIGIN;
  return {
    'access-control-allow-origin': allow,
    'access-control-allow-methods': 'GET,POST,DELETE,OPTIONS',
    'access-control-allow-headers': 'Content-Type, X-Admin-Token',
    'vary': 'Origin',
  };
}

function preflight(request: Request): Response {
  return new Response(null, { status: 204, headers: corsFor(request) });
}

/** json با CORS مبتنی بر مبدأ درخواست */
function jsonCors(data: unknown, status: number, request: Request): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      ...corsFor(request),
      'cache-control': 'no-store',
    },
  });
}

/** توکن‌باکت سادهٔ per-IP — پنجرهٔ ثابت ۶۰ ثانیه (per isolate؛ لایهٔ اول ضد سوءاستفاده) */
const rateBuckets = new Map<string, { windowStart: number; count: number }>();
export function rateLimit(request: Request, key: string, limitPerMinute: number): boolean {
  const ip = request.headers.get('cf-connecting-ip') ?? 'unknown';
  const k = `${key}:${ip}`;
  const now = Date.now();
  const b = rateBuckets.get(k);
  if (!b || now - b.windowStart >= 60_000) {
    rateBuckets.set(k, { windowStart: now, count: 1 });
    if (rateBuckets.size > 5000) rateBuckets.clear();
    return true;
  }
  b.count += 1;
  return b.count <= limitPerMinute;
}

/** ثبت رویداد ممیزی (append-only) — شکستش هرگز مسیر اصلی را نمی‌شکند */
async function auditLog(env: Env, actor: string, action: string, detail: string, ip?: string): Promise<void> {
  try {
    const db = createTursoClient(env);
    if (!db.available) return;
    await db.execute(
      'INSERT INTO system_audit_logs (at, actor, action, detail, ip) VALUES (?, ?, ?, ?, ?)',
      [Date.now(), actor, action, detail.slice(0, 1000), ip ?? null]
    );
  } catch {
    // جدول ممکن است هنوز مهاجرت نشده باشد — تشخیصی در /api/diagnostics دیده می‌شود
  }
}

// ---------------------------------------------------------------------------
// کندل‌ها — با پارامتر تایم‌فریم
// ---------------------------------------------------------------------------
async function fetchBinanceKlines(symbol: string, tf: keyof typeof TF_MAP, bars = 220): Promise<Candle[]> {
  const cfg = TF_MAP[tf];
  const n = Math.min(1000, Math.max(30, Math.floor(bars))); // سقف API بینس = ۱۰۰۰
  const endpoints = [
    `https://data-api.binance.vision/api/v3/klines?symbol=${encodeURIComponent(symbol)}&interval=${cfg.binance}&limit=${n}`,
    `https://api.binance.com/api/v3/klines?symbol=${encodeURIComponent(symbol)}&interval=${cfg.binance}&limit=${n}`,
  ];
  const diag: string[] = [];
  for (const url of endpoints) {
    try {
      const res = await fetch(url, {
        headers: { Accept: 'application/json', 'User-Agent': 'QuantOracle/2.0' },
        signal: AbortSignal.timeout(4500),
      });
      diag.push(`${new URL(url).host}:${res.status}`);
      if (!res.ok) continue;
      const raw = (await res.json()) as Array<[number, string, string, string, string, string]>;
      if (!Array.isArray(raw) || raw.length < 30) {
        diag.push('short');
        continue;
      }
      (workerDiag as Record<string, string[]>)[`${symbol}:${tf}`] = diag;
      return raw.map((row) => ({
        time: Number(row[0]),
        open: Number(row[1]),
        high: Number(row[2]),
        low: Number(row[3]),
        close: Number(row[4]),
        volume: Number(row[5]),
      }));
    } catch {
      diag.push(`${new URL(url).host}:ERR`);
    }
  }
  (workerDiag as Record<string, string[]>)[`${symbol}:${tf}`] = diag;
  throw new Error('Binance unavailable');
}

/** diagnosing از آخرین تلاش‌ها (برای ?debug=1) */
const workerDiag: Record<string, string[]> = {};

async function fetchOkxKlines(instId: string, tf: keyof typeof TF_MAP, bars = 220): Promise<Candle[]> {
  const cfg = TF_MAP[tf];
  const n = Math.min(300, Math.max(30, Math.floor(bars))); // سقف API اوکس = ۳۰۰
  const url = `https://www.okx.com/api/v5/market/candles?instId=${encodeURIComponent(instId)}&bar=${cfg.okx}&limit=${n}`;
  const res = await fetch(url, {
    headers: { Accept: 'application/json', 'User-Agent': 'QuantOracle/2.0' },
    signal: AbortSignal.timeout(4500),
  });
  if (!res.ok) throw new Error(`OKX HTTP ${res.status}`);
  const payload = (await res.json()) as {
    code?: string;
    data?: Array<[string, string, string, string, string, string]>;
  };
  const rows = payload?.data;
  if (payload?.code !== '0' || !Array.isArray(rows) || rows.length < 30) {
    throw new Error('Insufficient OKX bars');
  }
  // OKX: نزولی (جدیدترین اول) → صعودی
  return rows
    .map((row) => ({
      time: Number(row[0]),
      open: Number(row[1]),
      high: Number(row[2]),
      low: Number(row[3]),
      close: Number(row[4]),
      volume: Number(row[5]),
    }))
    .reverse();
}

async function fetchBybitKlines(symbol: string, tf: keyof typeof TF_MAP, bars = 220): Promise<Candle[]> {
  const n = Math.min(1000, Math.max(30, Math.floor(bars))); // سقف API بای‌بیت = ۱۰۰۰
  const cfg = TF_MAP[tf];
  const url = `https://api.bybit.com/v5/market/kline?category=spot&symbol=${encodeURIComponent(symbol)}&interval=${cfg.bybit}&limit=${n}`;
  const res = await fetch(url, {
    headers: { Accept: 'application/json', 'User-Agent': 'QuantOracle/2.0' },
    signal: AbortSignal.timeout(4500),
  });
  if (!res.ok) throw new Error(`Bybit HTTP ${res.status}`);
  const payload = (await res.json()) as {
    retCode?: number;
    result?: { list?: Array<[string, string, string, string, string, string, string]> };
  };
  const rows = payload?.result?.list;
  if (payload?.retCode !== 0 || !Array.isArray(rows) || rows.length < 30) {
    throw new Error('Insufficient Bybit bars');
  }
  return rows
    .map((row) => ({
      time: Number(row[0]),
      open: Number(row[1]),
      high: Number(row[2]),
      low: Number(row[3]),
      close: Number(row[4]),
      volume: Number(row[5]),
    }))
    .reverse();
}

async function fetchKlinesChain(
  symbol: string,
  instId: string,
  tf: keyof typeof TF_MAP,
  bars = 220
): Promise<{ candles: Candle[]; source: string; diag?: string[] }> {
  const attempt = async (): Promise<{ candles: Candle[]; source: string; diag?: string[] }> => {
    try {
      return { candles: await fetchBinanceKlines(symbol, tf, bars), source: 'binance_vision' };
    } catch (binanceErr) {
      try {
        return { candles: await fetchOkxKlines(instId, tf, bars), source: 'okx' };
      } catch (okxErr) {
        try {
          return {
            candles: await fetchBybitKlines(symbol, tf, bars),
            source: 'bybit',
            diag: [`okx:${(okxErr as Error).message}`],
          };
        } catch (bybitErr) {
          throw new Error(
            `all sources failed: okx:${(okxErr as Error).message} bybit:${(bybitErr as Error).message} binance:${(binanceErr as Error).message}`
          );
        }
      }
    }
  };
  // v2.8.0 - yek talash-e mojadad pas az 300ms: moj-e 429-e OKX/Binance gozarast
  try {
    return await attempt();
  } catch (firstErr) {
    await new Promise((r) => setTimeout(r, 300));
    try {
      return await attempt();
    } catch {
      throw firstErr;
    }
  }
}

// ---------------------------------------------------------------------------
// تیکرها
// ---------------------------------------------------------------------------
async function fetchOkxTickers(): Promise<Record<string, { price: number; change24hPct: number }>> {
  const url = 'https://www.okx.com/api/v5/market/tickers?instType=SPOT';
  const res = await fetch(url, {
    headers: { Accept: 'application/json', 'User-Agent': 'QuantOracle/2.0' },
    signal: AbortSignal.timeout(4000),
  });
  if (!res.ok) return {};
  const payload = (await res.json()) as {
    code?: string;
    data?: Array<{ instId: string; last: string; open24h: string }>;
  };
  if (payload?.code !== '0' || !Array.isArray(payload.data)) return {};

  const wanted = new Set(
    Object.values(BINANCE_SYMBOLS).map((s) => `${s.replace(/USDT$/, '')}-USDT`)
  );
  const out: Record<string, { price: number; change24hPct: number }> = {};
  for (const row of payload.data) {
    if (!wanted.has(row.instId)) continue;
    const last = Number(row.last);
    const open24 = Number(row.open24h);
    if (!Number.isFinite(last)) continue;
    out[row.instId] = {
      price: last,
      change24hPct: open24 > 0 ? Number(((last - open24) / open24) * 100) : 0,
    };
  }
  return out;
}

async function fetchBinanceTickers(): Promise<Record<string, { price: number; change24hPct: number }>> {
  const symbols = JSON.stringify(Object.values(BINANCE_SYMBOLS));
  const endpoints = [
    `https://data-api.binance.vision/api/v3/ticker/24hr?symbols=${encodeURIComponent(symbols)}`,
    `https://api.binance.com/api/v3/ticker/24hr?symbols=${encodeURIComponent(symbols)}`,
  ];
  for (const url of endpoints) {
    try {
      const res = await fetch(url, {
        headers: { Accept: 'application/json', 'User-Agent': 'QuantOracle/2.0' },
        signal: AbortSignal.timeout(4000),
      });
      if (!res.ok) continue;
      const rows = (await res.json()) as Array<{
        symbol: string;
        lastPrice: string;
        priceChangePercent: string;
      }>;
      if (!Array.isArray(rows)) continue;
      const out: Record<string, { price: number; change24hPct: number }> = {};
      for (const row of rows) {
        out[row.symbol] = {
          price: Number(row.lastPrice),
          change24hPct: Number(row.priceChangePercent),
        };
      }
      return out;
    } catch {
      // endpoint بعدی
    }
  }
  return {};
}

// ---------------------------------------------------------------------------
// دفتر سفارشات — عدم تعادل ±۲٪ + دیوار خرید/فروش
// ---------------------------------------------------------------------------
interface DepthBook {
  bids: Array<[number, number]>; // [price, qty] نزولی
  asks: Array<[number, number]>; // [price, qty] صعودی
  source: string;
}

async function fetchBinanceDepth(symbol: string): Promise<DepthBook> {
  const url = `https://data-api.binance.vision/api/v3/depth?symbol=${encodeURIComponent(symbol)}&limit=100`;
  const res = await fetch(url, {
    headers: { Accept: 'application/json', 'User-Agent': 'QuantOracle/2.0' },
    signal: AbortSignal.timeout(4500),
  });
  if (!res.ok) throw new Error(`Binance depth HTTP ${res.status}`);
  const payload = (await res.json()) as { bids?: Array<[string, string]>; asks?: Array<[string, string]> };
  if (!payload.bids?.length || !payload.asks?.length) throw new Error('empty book');
  return {
    bids: payload.bids.map(([p, q]) => [Number(p), Number(q)]),
    asks: payload.asks.map(([p, q]) => [Number(p), Number(q)]),
    source: 'binance_vision',
  };
}

async function fetchOkxDepth(instId: string): Promise<DepthBook> {
  const url = `https://www.okx.com/api/v5/market/books?instId=${encodeURIComponent(instId)}&sz=100`;
  const res = await fetch(url, {
    headers: { Accept: 'application/json', 'User-Agent': 'QuantOracle/2.0' },
    signal: AbortSignal.timeout(4500),
  });
  if (!res.ok) throw new Error(`OKX books HTTP ${res.status}`);
  const payload = (await res.json()) as {
    code?: string;
    data?: Array<{ asks?: Array<[string, string, string, string]>; bids?: Array<[string, string, string, string]> }>;
  };
  const book = payload?.data?.[0];
  if (payload?.code !== '0' || !book?.asks?.length || !book?.bids?.length) {
    throw new Error('empty OKX book');
  }
  const bids: Array<[number, number]> = book.bids
    .map((r) => [Number(r[0]), Number(r[1])] as [number, number])
    .filter(([p, q]) => Number.isFinite(p) && Number.isFinite(q))
    .sort((a, b) => b[0] - a[0]);
  const asks: Array<[number, number]> = book.asks
    .map((r) => [Number(r[0]), Number(r[1])] as [number, number])
    .filter(([p, q]) => Number.isFinite(p) && Number.isFinite(q))
    .sort((a, b) => a[0] - b[0]);
  if (bids.length === 0 || asks.length === 0) throw new Error('OKX book parse failed');
  return { bids, asks, source: 'okx' };
}

async function fetchBybitDepth(symbol: string): Promise<DepthBook> {
  const url = `https://api.bybit.com/v5/market/orderbook?category=spot&symbol=${encodeURIComponent(symbol)}&limit=50`;
  const res = await fetch(url, {
    headers: { Accept: 'application/json', 'User-Agent': 'QuantOracle/2.0' },
    signal: AbortSignal.timeout(4500),
  });
  if (!res.ok) throw new Error(`Bybit orderbook HTTP ${res.status}`);
  const payload = (await res.json()) as {
    retCode?: number;
    result?: { b?: Array<[string, string]>; a?: Array<[string, string]> };
  };
  const b = payload?.result?.b;
  const a = payload?.result?.a;
  if (payload?.retCode !== 0 || !b?.length || !a?.length) throw new Error('empty Bybit book');
  return {
    bids: b.map(([p, q]) => [Number(p), Number(q)] as [number, number]).sort((x, y) => y[0] - x[0]),
    asks: a.map(([p, q]) => [Number(p), Number(q)] as [number, number]).sort((x, y) => x[0] - y[0]),
    source: 'bybit',
  };
}

function analyzeBook(book: DepthBook): {
  imbalance: number;
  sellWall: boolean;
  buyWall: boolean;
} {
  const bestBid = book.bids[0][0];
  const bestAsk = book.asks[0][0];
  const mid = (bestBid + bestAsk) / 2;
  const zoneLow = mid * 0.98;
  const zoneHigh = mid * 1.02;

  const bidsIn = book.bids.filter(([p]) => p >= zoneLow);
  const asksIn = book.asks.filter(([p]) => p <= zoneHigh);
  const bidQty = bidsIn.reduce((s, [, q]) => s + q, 0);
  const askQty = asksIn.reduce((s, [, q]) => s + q, 0);
  const total = bidQty + askQty;
  const imbalance = total > 0 ? bidQty / total : 0.5;

  const median = (arr: Array<[number, number]>) => {
    if (arr.length === 0) return 0;
    const qs = arr.map(([, q]) => q).sort((x, y) => x - y);
    return qs[Math.floor(qs.length / 2)] ?? 0;
  };
  const bidMedian = median(bidsIn);
  const askMedian = median(asksIn);
  const maxBid = bidsIn.reduce((m, [, q]) => Math.max(m, q), 0);
  const maxAsk = asksIn.reduce((m, [, q]) => Math.max(m, q), 0);

  return {
    imbalance,
    sellWall: askMedian > 0 && maxAsk > askMedian * 5,
    buyWall: bidMedian > 0 && maxBid > bidMedian * 5,
  };
}

// ---------------------------------------------------------------------------
// تقویم اقتصادی — کش ۱۵ دقیقه‌ای روی edge + پشتیبان Turso (v2.0.1)
// منبع اول: آینهٔ GitHub (از edge قابل واکشی) · بعد nfs و cdn-nfs
// اگر هر سه منبع در دسترس نبودند، آخرین تقویم ذخیره‌شده در Turso
// (تا ۲۴ ساعت) برگردانده می‌شود تا گیت خبر کور نشود.
// ---------------------------------------------------------------------------
interface NewsCache {
  at: number;
  events: WireEvent[];
  stale?: boolean;
}
let newsCache: NewsCache | null = null;
const NEWS_TTL_MS = 15 * 60 * 1000;
const NEWS_TURSO_MAX_AGE_MS = 24 * 60 * 60 * 1000;
let newsDiag: string[] = [];
/** وضعیت آخرین پایش Turso — در diag درخواست بعدی گزارش می‌شود */
let lastNewsPersist: { at: number; ok: boolean } | null = null;

async function persistNewsToTurso(env: Env, events: WireEvent[]): Promise<void> {
  try {
    const db = createTursoClient(env);
    if (!db.available) return;
    await db.batch([
      {
        sql: `CREATE TABLE IF NOT EXISTS news_cache (
                id INTEGER PRIMARY KEY CHECK (id = 1),
                fetched_at INTEGER NOT NULL,
                payload TEXT NOT NULL
              )`,
      },
      {
        sql: `INSERT OR REPLACE INTO news_cache (id, fetched_at, payload)
              VALUES (1, ?, ?)`,
        args: [Date.now(), JSON.stringify(events.slice(0, 300))],
      },
    ]);
    lastNewsPersist = { at: Date.now(), ok: true };
  } catch {
    lastNewsPersist = { at: Date.now(), ok: false };
    newsDiag.push('turso-news:PERSIST_ERR');
  }
}

async function loadNewsFromTurso(env: Env): Promise<WireEvent[] | null> {
  try {
    const db = createTursoClient(env);
    if (!db.available) return null;
    await db.execute(
      `CREATE TABLE IF NOT EXISTS news_cache (
         id INTEGER PRIMARY KEY CHECK (id = 1),
         fetched_at INTEGER NOT NULL,
         payload TEXT NOT NULL
       )`
    );
    const result = await db.execute(
      `SELECT fetched_at, payload FROM news_cache WHERE id = 1 LIMIT 1`
    );
    const row = result.rows[0];
    if (!row) return null;
    const fetchedAt = Number(row.fetched_at);
    if (!Number.isFinite(fetchedAt) || Date.now() - fetchedAt > NEWS_TURSO_MAX_AGE_MS) {
      newsDiag.push('turso-news:STALE_SKIP');
      return null;
    }
    const parsed = JSON.parse(String(row.payload)) as unknown;
    if (!Array.isArray(parsed)) return null;
    newsDiag.push(`turso-news:HIT(age=${Math.round((Date.now() - fetchedAt) / 60000)}m)`);
    return parsed as WireEvent[];
  } catch {
    newsDiag.push('turso-news:LOAD_ERR');
    return null;
  }
}

async function fetchNewsCalendar(env: Env, ctx?: ExecutionContext): Promise<NewsCache['events']> {
  if (newsCache && Date.now() - newsCache.at < NEWS_TTL_MS) {
    newsDiag.push('edge-cache:HIT');
    return newsCache.events;
  }
  for (const url of NEWS_SOURCES) {
    try {
      const res = await fetch(url, {
        headers: { Accept: 'application/json', 'User-Agent': 'QuantOracle/2.7.0' },
        signal: AbortSignal.timeout(6000),
      });
      newsDiag.push(`${new URL(url).host}:${res.status}`);
      if (!res.ok) continue;
      const rows = (await res.json()) as unknown;
      if (!Array.isArray(rows)) continue;
      const events = normalizeFfEvents(rows);
      if (events.length === 0) continue;
      newsCache = { at: Date.now(), events };
      // نکتهٔ مهم: بدون ctx.waitUntil، پرامیس شناور بعد از برگشت پاسخ
      // توسط runtime ورکرها قطع می‌شود — پایش Turso هرگز کامل نمی‌شد.
      if (ctx) ctx.waitUntil(persistNewsToTurso(env, events));
      return events;
    } catch {
      newsDiag.push(`${new URL(url).host}:ERR`);
      // endpoint بعدی
    }
  }
  // همهٔ منابع ناموفق — پشتیبان Turso
  const cached = await loadNewsFromTurso(env);
  if (cached && cached.length > 0) {
    newsCache = { at: Date.now() - (NEWS_TTL_MS - 5 * 60 * 1000), events: cached, stale: true };
    return cached;
  }
  return [];
}

// ---------------------------------------------------------------------------
// v4.0.0 — منبع FX معتبر برای EURUSD (§8 مأموریت: دادهٔ Binance مرجع رسمی EURUSD نیست)
// TwelveData REST — کلید فقط به‌صورت Cloudflare secret (TWELVEDATA_API_KEY).
// نبود کلید = پاسخ صادقانهٔ unavailable؛ هیچ دادهٔ ساختگی تولید نمی‌شود.
// ---------------------------------------------------------------------------
function parseFxTime(dt: string): number {
  // "2026-11-30 20:05:00" به UTC ms
  const m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?$/.exec(dt);
  if (!m) return NaN;
  return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]), Number(m[6] ?? 0));
}

async function fetchFxKlines(env: Env, tf: keyof typeof TF_MAP, bars = 220): Promise<Candle[]> {
  const key = env.TWELVEDATA_API_KEY;
  if (!key) throw new Error('FX source not configured (TWELVEDATA_API_KEY)');
  if (tf !== '1m' && tf !== '5m' && tf !== '15m' && tf !== '1h') throw new Error('unsupported FX timeframe');
  const interval = tf === '1m' ? '1min' : tf === '5m' ? '5min' : tf === '15m' ? '15min' : '1h';
  const n = Math.min(5000, Math.max(30, Math.floor(bars))); // سقف عملی TwelveData
  const url = `https://api.twelvedata.com/time_series?symbol=EUR/USD&interval=${interval}&outputsize=${n}&apikey=${encodeURIComponent(key)}`;
  const res = await fetch(url, { signal: AbortSignal.timeout(8000) });
  if (!res.ok) throw new Error(`FX HTTP ${res.status}`);
  const payload = (await res.json()) as {
    status?: string;
    message?: string;
    values?: Array<{ datetime: string; open: string; high: string; low: string; close: string }>;
  };
  if (payload.status === 'error' || !Array.isArray(payload.values) || payload.values.length < 30) {
    throw new Error(payload.message ?? 'FX payload invalid');
  }
  // TwelveData: جدیدترین اول → صعودی
  const rows = payload.values
    .map((v) => ({
      time: parseFxTime(v.datetime),
      open: Number(v.open),
      high: Number(v.high),
      low: Number(v.low),
      close: Number(v.close),
      volume: 0, // FX spot حجم متمرکز ندارد؛ لایه‌های حجم fail-open می‌مانند
    }))
    .filter((c) => Number.isFinite(c.time) && c.open > 0 && c.close > 0)
    .sort((a, b) => a.time - b.time);
  return rows;
}

function isFxAsset(assetId: string): boolean {
  return assetId === 'EURUSD';
}

// ---------------------------------------------------------------------------
// Turso — تاریخچهٔ سروری
// ---------------------------------------------------------------------------
export interface SignalWire {
  id: string;
  issued_at: number;
  candle_open_time: number;
  candle_close_time: number;
  asset_id: string;
  asset_label: string;
  direction: 'CALL' | 'PUT';
  confidence: number;
  entry_price: number;
  entry_quote: number | null;
  close_price: number | null;
  status: 'PENDING' | 'WIN' | 'LOSS' | 'TIE';
  settle_source: string | null;
  settle_quality: 'exact' | 'approximate' | null;
  decimals: number;
  tf: '5m' | '15m';
  reasons: string | null;
}

function signalWireGuard(r: unknown): SignalWire | null {
  const x = r as Partial<SignalWire>;
  if (
    typeof x?.id !== 'string' ||
    x.id.length < 6 || x.id.length > 160 ||
    !Number.isFinite(x.issued_at) ||
    !Number.isFinite(x.candle_open_time) ||
    !Number.isFinite(x.candle_close_time) ||
    typeof x.asset_id !== 'string' ||
    (x.direction !== 'CALL' && x.direction !== 'PUT') ||
    !Number.isFinite(x.entry_price) ||
    (x.entry_price as number) <= 0 ||
    !Number.isFinite(x.confidence) || (x.confidence as number) < 50 || (x.confidence as number) > 100 ||
    (x.candle_close_time! <= x.candle_open_time!) ||
    Math.abs((x.candle_open_time! % 300000)) > 30000 ||
    x.candle_close_time! - x.candle_open_time! !== (x.tf === '15m' ? 900000 : 300000) ||
    !Object.prototype.hasOwnProperty.call(BINANCE_SYMBOLS, x.asset_id) ||
    !Number.isFinite(x.decimals) || (x.decimals as number) < 0 || (x.decimals as number) > 10 ||
    (x.status !== 'PENDING' && (!Number.isFinite(x.close_price) || (x.close_price as number) <= 0)) ||
    !['PENDING', 'WIN', 'LOSS', 'TIE'].includes(String(x.status))
  ) {
    return null;
  }
  return {
    id: x.id,
    issued_at: x.issued_at!,
    candle_open_time: x.candle_open_time!,
    candle_close_time: x.candle_close_time!,
    asset_id: x.asset_id,
    asset_label: typeof x.asset_label === 'string' ? x.asset_label : x.asset_id,
    direction: x.direction,
    confidence: Number.isFinite(x.confidence) ? Math.round(x.confidence!) : 0,
    entry_price: x.entry_price!,
    entry_quote: Number.isFinite(x.entry_quote as number) ? (x.entry_quote as number) : null,
    close_price: Number.isFinite(x.close_price as number) ? (x.close_price as number) : null,
    status: x.status as SignalWire['status'],
    settle_source: typeof x.settle_source === 'string' ? x.settle_source : null,
    settle_quality: x.settle_quality === 'exact' || x.settle_quality === 'approximate' ? x.settle_quality : null,
    decimals: Number.isFinite(x.decimals) ? Math.round(x.decimals!) : 2,
    tf: x.tf === '15m' ? '15m' : '5m',
    reasons: typeof x.reasons === 'string' ? x.reasons.slice(0, 2000) : null,
  };
}

/** v2.8.0 — ترمیم خوانش رکوردهای قدیمی (درخواست کاربر: مساوی هرگز «بازنده» نیست):
 *  DOGEUSDT زنده: entry=close=0.05881 با موتور قدیمی LOSS شده بود؛
 *  AVAXUSDT زنده: 6.797/6.805 با dec=2 در جدول هر دو «6.80» دیده می‌شد ولی LOSS بود.
 *  داوری نمایش‌سازگار روی همین ردیف اعمال و در پاسخ خوانش تصحیح می‌شود؛
 *  کلاینت همین رکوردِ اصلاح‌شده را در upsert بعدی برمی‌گرداند → Turso خود-ترمیم می‌شود. */
function reconcileWireRow(row: Record<string, unknown>): Record<string, unknown> {
  const status = String(row.status ?? '');
  if (status !== 'WIN' && status !== 'LOSS') return row;
  const entry = Number(row.entry_price);
  const close = Number(row.close_price);
  const decimals = Number(row.decimals ?? 2);
  if (!Number.isFinite(entry) || !Number.isFinite(close) || !Number.isFinite(decimals)) return row;
  const q = (v: number) => Number(v.toFixed(Math.max(0, Math.min(10, Math.round(decimals)))));
  const e = q(entry);
  const c = q(close);
  let next: string;
  if (e === c) {
    next = 'TIE';
  } else {
    const dir = String(row.direction) === 'PUT' ? 'PUT' : 'CALL';
    next = dir === 'CALL' ? (c > e ? 'WIN' : 'LOSS') : (c < e ? 'WIN' : 'LOSS');
  }
  if (next === status) return row;
  return { ...row, status: next, entry_price: e, close_price: c };
}

async function getSignals(env: Env, limit: number): Promise<Response> {
  const db = createTursoClient(env);
  if (!db.available) return json({ available: false, records: [] });
  try {
    const safeLimit = Math.max(1, Math.min(200, limit));
    const result = await db.execute(
      `SELECT id, issued_at, candle_open_time, candle_close_time, asset_id, asset_label,
              direction, confidence, entry_price, entry_quote, close_price, status,
              settle_source, settle_quality, decimals, tf, reasons
       FROM signal_records
       ORDER BY issued_at DESC
       LIMIT ${safeLimit}`
    );
    return json({ available: true, records: (result.rows as Record<string, unknown>[]).map(reconcileWireRow) });
  } catch (e) {
    return json({ available: false, error: (e as Error).message }, 503);
  }
}

/** v4.0.0 — قابل تست: سازگاری ادعای وضعیت تسویه با داوری سرور (ضد دست‌کاری §16) */
export function judgeWireConsistency(r: SignalWire): { ok: boolean; reason?: string } {
  if (r.status === 'PENDING' || r.close_price === null) return { ok: true };
  const verdict = judgeSignal(r.direction, r.entry_price, r.close_price, r.decimals);
  if (verdict.status !== r.status) {
    return { ok: false, reason: `وضعیت ادعایی ${r.status} با داوری سرور (${verdict.status}) ناسازگار است` };
  }
  if (verdict.entryPrice !== r.entry_price || verdict.closePrice !== r.close_price) {
    return { ok: false, reason: 'اعداد ورود/تسویه با رُند نمایش‌سازگار هم‌خوان نیست' };
  }
  return { ok: true };
}

async function postSignals(env: Env, request: Request, ctx?: ExecutionContext): Promise<Response> {
  const db = createTursoClient(env);
  if (!db.available) {
    return json({ available: false, note: 'Turso secrets not configured' }, 503);
  }
  try {
    const body = (await request.json()) as { records?: unknown[] };
    const wires = (body.records ?? [])
      .map(signalWireGuard)
      .filter((r): r is SignalWire => r !== null)
      .slice(0, 100);
    if (wires.length === 0) return json({ available: true, saved: 0 });

    // v4.0.0 — §16 ضد دست‌کاری: ادعای وضعیت تسویه‌شده باید با داوری سمت سرور سازگار باشد.
    // رکوردهای ناسازگار رد می‌شوند و در گزارش + ممیزی ثبت می‌شوند؛ رکوردهای معتبر ذخیره می‌شوند.
    const rejected: Array<{ id: string; reason: string }> = [];
    const accepted: SignalWire[] = [];
    for (const r of wires) {
      const consistency = judgeWireConsistency(r);
      if (!consistency.ok) {
        rejected.push({ id: r.id, reason: consistency.reason ?? 'ناسازگار با داوری سرور' });
        continue;
      }
      accepted.push(r);
    }
    if (rejected.length > 0) {
      ctx?.waitUntil?.(auditLog(env, 'signal-write-guard', 'tamper-rejected', JSON.stringify(rejected)));
    }
    if (accepted.length === 0) {
      return json({ available: true, saved: 0, rejected }, 200);
    }

    const stmts = accepted.map((r) => ({
      sql: `INSERT INTO signal_records
            (id, issued_at, candle_open_time, candle_close_time, asset_id, asset_label,
             direction, confidence, entry_price, entry_quote, close_price, status,
             settle_source, settle_quality, decimals, tf, reasons)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(id) DO UPDATE SET
              entry_price = excluded.entry_price, entry_quote = excluded.entry_quote,
              close_price = excluded.close_price, status = excluded.status,
              settle_source = excluded.settle_source, settle_quality = excluded.settle_quality,
              decimals = excluded.decimals, tf = excluded.tf, reasons = excluded.reasons
            WHERE signal_records.status = 'PENDING'`,
      args: [
        r.id, r.issued_at, r.candle_open_time, r.candle_close_time,
        r.asset_id, r.asset_label, r.direction, r.confidence, r.entry_price,
        r.entry_quote, r.close_price, r.status, r.settle_source, r.settle_quality,
        r.decimals, r.tf, r.reasons,
      ],
    }));
    await db.batch(stmts);
    return json({ available: true, saved: accepted.length, rejected: rejected.length > 0 ? rejected : undefined });
  } catch (e) {
    return json({ available: false, error: (e as Error).message }, 503);
  }
}

/** v2.9.0 — پاک‌سازی ماندگار تاریخچه (درخواست کاربر: «چرا تاریخچه را پاک می‌کنم باز برمی‌گردد»)
 *  DELETE /api/signals فقط با Cloudflare secret به نام SIGNALS_ADMIN_TOKEN مجاز است.
 *  از هدر ثابت و قابل حدس به‌عنوان احراز هویت استفاده نمی‌شود. */
async function clearSignals(env: Env, request: Request): Promise<Response> {
  const adminToken = env.SIGNALS_ADMIN_TOKEN;
  if (!adminToken || request.headers.get('x-admin-token') !== adminToken) {
    return json({ available: false, error: 'Admin authorization required' }, 401);
  }
  const db = createTursoClient(env);
  if (!db.available) return json({ available: false, error: 'Turso secrets not configured' }, 503);
  try {
    const result = await db.execute('DELETE FROM signal_records');
    return json({ available: true, cleared: result.rowsAffected ?? 0, clearedAt: Date.now() });
  } catch (e) {
    return json({ available: false, error: (e as Error).message }, 503);
  }
}

async function getStats(env: Env): Promise<Response> {
  const db = createTursoClient(env);
  if (!db.available) return json({ available: false, settled: 0, wins: 0, losses: 0, winRate: null });
  try {
    const result = await db.execute(
      `SELECT
         COUNT(*) AS settled,
         SUM(CASE WHEN status = 'WIN' THEN 1 ELSE 0 END) AS wins,
         SUM(CASE WHEN status = 'LOSS' THEN 1 ELSE 0 END) AS losses
       FROM signal_records
       WHERE status IN ('WIN', 'LOSS')`
    );
    const row = result.rows[0] ?? {};
    const settled = Number(row.settled ?? 0);
    const wins = Number(row.wins ?? 0);
    const losses = Number(row.losses ?? 0);
    return json({
      available: true,
      settled,
      wins,
      losses,
      winRate: settled > 0 ? Number((((wins / settled) * 100)).toFixed(1)) : null,
      updatedAt: Date.now(),
    });
  } catch (e) {
    return json({ available: false, error: (e as Error).message }, 503);
  }
}

// ---------------------------------------------------------------------------
// v4.0.0 — APIهای تحلیلی: diagnostics · calibration · monitoring · backtest · schema
// ---------------------------------------------------------------------------
interface MigrationsBody { statements: string[] }

const MIGRATION_004_STATEMENTS: string[] = [
  `ALTER TABLE signal_records ADD COLUMN entry_source TEXT`,
  `ALTER TABLE signal_records ADD COLUMN strategy_version TEXT`,
  `ALTER TABLE signal_records ADD COLUMN decision_version TEXT`,
  `ALTER TABLE signal_records ADD COLUMN weights_version TEXT`,
  `ALTER TABLE signal_records ADD COLUMN model_version TEXT`,
  `ALTER TABLE signal_records ADD COLUMN calibrated_probability REAL`,
  `ALTER TABLE signal_records ADD COLUMN market_regime TEXT`,
  `ALTER TABLE signal_records ADD COLUMN final_tier TEXT`,
  `ALTER TABLE signal_records ADD COLUMN data_quality_score INTEGER`,
  `CREATE TABLE IF NOT EXISTS signal_evaluations (id TEXT PRIMARY KEY, signal_id TEXT NOT NULL, evaluated_at INTEGER NOT NULL, stages TEXT, call_score REAL, put_score REAL, final_tier TEXT, model_version TEXT, created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000))`,
  `CREATE INDEX IF NOT EXISTS idx_signal_evaluations_signal ON signal_evaluations (signal_id)`,
  `CREATE TABLE IF NOT EXISTS candle_data (asset_id TEXT NOT NULL, tf TEXT NOT NULL, open_time INTEGER NOT NULL, open REAL NOT NULL, high REAL NOT NULL, low REAL NOT NULL, close REAL NOT NULL, volume REAL NOT NULL, source TEXT, received_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000), PRIMARY KEY (asset_id, tf, open_time))`,
  `CREATE TABLE IF NOT EXISTS market_snapshots (id TEXT PRIMARY KEY, asset_id TEXT NOT NULL, tf TEXT NOT NULL, regime TEXT, metrics TEXT, taken_at INTEGER NOT NULL)`,
  `CREATE INDEX IF NOT EXISTS idx_market_snapshots_asset ON market_snapshots (asset_id, taken_at DESC)`,
  `CREATE TABLE IF NOT EXISTS strategy_versions (id TEXT PRIMARY KEY, strategy_id TEXT NOT NULL, version TEXT NOT NULL, weights_version TEXT NOT NULL, status TEXT NOT NULL CHECK (status IN ('champion', 'challenger', 'retired')), activated_at INTEGER NOT NULL, notes TEXT, created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000))`,
  `CREATE TABLE IF NOT EXISTS backtest_runs (id TEXT PRIMARY KEY, asset_id TEXT NOT NULL, tf TEXT NOT NULL, mode TEXT NOT NULL, params TEXT, result TEXT, created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000))`,
  `CREATE INDEX IF NOT EXISTS idx_backtest_runs_asset ON backtest_runs (asset_id, created_at DESC)`,
  `CREATE TABLE IF NOT EXISTS calibration_models (id TEXT PRIMARY KEY, model TEXT NOT NULL, method TEXT NOT NULL, n_train INTEGER NOT NULL, n_holdout INTEGER NOT NULL, brier REAL, log_loss REAL, ece10 REAL, created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000))`,
  `CREATE TABLE IF NOT EXISTS performance_metrics (id TEXT PRIMARY KEY, computed_at INTEGER NOT NULL, window TEXT NOT NULL, win_rate REAL, ci_low REAL, ci_high REAL, payload TEXT, created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000))`,
  `CREATE TABLE IF NOT EXISTS data_quality_events (id TEXT PRIMARY KEY, asset_id TEXT NOT NULL, tf TEXT NOT NULL, source TEXT NOT NULL, status TEXT NOT NULL, quality_score INTEGER, issues TEXT, checked_at INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS system_audit_logs (id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, actor TEXT NOT NULL, action TEXT NOT NULL, detail TEXT, ip TEXT)`,
  `CREATE INDEX IF NOT EXISTS idx_audit_at ON system_audit_logs (at DESC)`,
  `CREATE VIEW IF NOT EXISTS signals AS SELECT * FROM signal_records`,
];

async function runSchemaMigrations(env: Env): Promise<{ applied: string[]; skipped: string[] }> {
  const applied: string[] = [];
  const skipped: string[] = [];
  const db = createTursoClient(env);
  if (!db.available) throw new Error('Turso secrets not configured');
  for (const sql of MIGRATION_004_STATEMENTS) {
    try {
      await db.execute(sql);
      applied.push(sql.slice(0, 60));
    } catch (e) {
      const msg = (e as Error).message;
      if (/duplicate|already exists/i.test(msg)) skipped.push(sql.slice(0, 60));
      else throw new Error(`${sql.slice(0, 60)} → ${msg}`);
    }
  }
  return { applied, skipped };
}

async function getLatestCalibration(env: Env): Promise<CalibrationModel | null> {
  try {
    const db = createTursoClient(env);
    if (!db.available) return null;
    const r = await db.execute('SELECT model FROM calibration_models ORDER BY created_at DESC LIMIT 1');
    const row = r.rows[0];
    if (!row) return null;
    return JSON.parse(String(row.model)) as CalibrationModel;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Router
// ---------------------------------------------------------------------------
const worker: Handler = {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);

    if (request.method === 'OPTIONS') return preflight(request);

    if (url.pathname.startsWith('/api/klines/')) {
      const assetId = decodeURIComponent(url.pathname.slice('/api/klines/'.length));
      const tfParam = url.searchParams.get('tf') ?? '5m';
      const tf = (tfParam in TF_MAP ? tfParam : '5m') as keyof typeof TF_MAP;
      // v4.0.0 — §8: EURUSD فقط از منبع FX معتبر؛ بدون کلید → پاسخ صادقانه (بدون دادهٔ ساختگی)
      if (isFxAsset(assetId)) {
        try {
          const candles = await fetchFxKlines(env, tf);
          return json({ candles, source: 'fx_provider', tf, fetchedAt: Date.now(), fx: true });
        } catch (fxErr) {
          return json(
            {
              available: false,
              error: 'FX source unavailable — official EURUSD signals are blocked (no synthetic fallback)',
              diag: url.searchParams.get('debug') === '1' ? (fxErr as Error).message : undefined,
            },
            503
          );
        }
      }
      const symbol = BINANCE_SYMBOLS[assetId];
      if (!symbol) return json({ error: 'Unknown assetId' }, 400);
      const instId = symbol.replace(/USDT$/, '') + '-USDT';
      try {
        const { candles, source } = await fetchKlinesChain(symbol, instId, tf);
        return json({ candles, source, tf, fetchedAt: Date.now() });
      } catch (e) {
        return json(
          {
            error: 'Upstream market data unavailable',
            diag: url.searchParams.get('debug') === '1' ? (e as Error).message : undefined,
          },
          503
        );
      }
    }

    if (url.pathname === '/api/tickers') {
      let map = await fetchBinanceTickers();
      let source: string = 'binance_vision';
      if (Object.keys(map).length === 0) {
        map = await fetchOkxTickers();
        source = 'okx';
      }
      const tickers: Record<
        string,
        { price: number; change24hPct: number; source: string; updatedAt: number }
      > = {};
      for (const [id, sym] of Object.entries(BINANCE_SYMBOLS)) {
        const instId = `${sym.replace(/USDT$/, '')}-USDT`;
        const row = map[sym] ?? map[instId];
        if (row) {
          tickers[id] = {
            price: row.price,
            change24hPct: Number(row.change24hPct.toFixed(2)),
            source,
            updatedAt: Date.now(),
          };
        }
      }
      return json({ tickers, updatedAt: Date.now() });
    }

    if (url.pathname === '/api/depth') {
      const assetId = url.searchParams.get('asset') ?? '';
      const symbol = BINANCE_SYMBOLS[assetId];
      if (!symbol) return json({ error: 'Unknown assetId' }, 400);
      const instId = symbol.replace(/USDT$/, '') + '-USDT';
      try {
        const book = await fetchBinanceDepth(symbol);
        const r = analyzeBook(book);
        return json({ available: true, assetId, ...r, updatedAt: Date.now() });
      } catch (bErr) {
        try {
          const book = await fetchOkxDepth(instId);
          const r = analyzeBook(book);
          return json({ available: true, assetId, ...r, updatedAt: Date.now() });
        } catch {
          try {
            const book = await fetchBybitDepth(symbol);
            const r = analyzeBook(book);
            return json({ available: true, assetId, ...r, updatedAt: Date.now() });
          } catch (bbErr) {
            return json({
              available: false,
              diag: `${(bErr as Error).message} | ${(bbErr as Error).message}`,
            });
          }
        }
      }
    }

    if (url.pathname === '/api/news') {
      newsDiag = [];
      try {
        // تشخیصی: force=turso — مسیر پشتیبان را بدون توجه به کش edge می‌سنجد
        if (url.searchParams.get('force') === 'turso') {
          const fallback = await loadNewsFromTurso(env);
          const highFb = highImpactEvents(fallback ?? []);
          return json({
            available: !!fallback && fallback.length > 0,
            stale: true,
            source: 'turso-fallback',
            events: (fallback ?? []).slice(0, 60),
            highCount: highFb.length,
            diag: [...newsDiag],
          });
        }
        const events = await fetchNewsCalendar(env, ctx);
        const high = highImpactEvents(events);
        return json({
          available: events.length > 0,
          stale: newsCache?.stale === true,
          events: events.slice(0, 60),
          highCount: high.length,
          diag:
            url.searchParams.get('debug') === '1'
              ? [...newsDiag, ...(lastNewsPersist ? [`turso-news:LAST=${lastNewsPersist.ok ? 'OK' : 'ERR'}`] : [])]
              : undefined,
        });
      } catch (e) {
        return json({ available: false, error: (e as Error).message });
      }
    }

    if (url.pathname === '/api/signals' && request.method === 'GET') {
      const limit = Number(url.searchParams.get('limit') ?? '100');
      return getSignals(env, Number.isFinite(limit) ? limit : 100);
    }

    if (url.pathname === '/api/signals' && request.method === 'POST') {
      if (!originAllowed(request)) return jsonCors({ available: false, error: 'Origin not allowed' }, 403, request);
      if (!rateLimit(request, 'signals-post', 30)) return jsonCors({ available: false, error: 'Rate limit exceeded' }, 429, request);
      return postSignals(env, request, ctx);
    }

    if (url.pathname === '/api/signals' && request.method === 'DELETE') {
      const adminToken = env.SIGNALS_ADMIN_TOKEN;
      const tokenOk = adminToken && request.headers.get('x-admin-token') === adminToken;
      if (!tokenOk) {
        ctx.waitUntil(auditLog(env, 'anonymous', 'signals-delete-denied', 'بدون توکن مدیریتی', request.headers.get('cf-connecting-ip') ?? undefined));
        return json({ available: false, error: 'Admin authorization required' }, 401);
      }
      if (!rateLimit(request, 'signals-delete', 3)) return jsonCors({ available: false, error: 'Rate limit exceeded' }, 429, request);
      const result = await clearSignals(env, request);
      ctx.waitUntil(auditLog(env, 'admin', 'signals-delete', 'تاریخچه پاک شد', request.headers.get('cf-connecting-ip') ?? undefined));
      return result;
    }

    if (url.pathname === '/api/stats') {
      return getStats(env);
    }

    // ---- v4.0.0 — APIهای تحلیلی (§14 مأموریت: همه از داده/محاسبهٔ واقعی؛ عدد ساختگی ممنوع) ----

    if (url.pathname === '/api/diagnostics') {
      const probeAsset = url.searchParams.get('asset') ?? 'BTCUSDT';
      const symbol = BINANCE_SYMBOLS[probeAsset] ?? 'BTCUSDT';
      const instId = symbol.replace(/USDT$/, '') + '-USDT';
      const t0 = Date.now();
      let klinesSource: string | null = null;
      let klinesMs: number | null = null;
      let klinesCount: number | null = null;
      let klinesError: string | null = null;
      try {
        const r = await fetchKlinesChain(symbol, instId, '5m');
        klinesSource = r.source;
        klinesCount = r.candles.length;
        klinesMs = Date.now() - t0;
      } catch (e) {
        klinesError = (e as Error).message;
      }
      let fxAvailable = false;
      let fxError: string | null = null;
      try {
        const fx = await fetchFxKlines(env, '5m');
        fxAvailable = fx.length >= 30;
        if (!fxAvailable) fxError = 'short fx payload';
      } catch (e) {
        fxError = (e as Error).message;
      }
      let newsCount: number | null = null;
      try {
        newsCount = (await fetchNewsCalendar(env, ctx)).length;
      } catch { newsCount = null; }
      const db = createTursoClient(env);
      let schemaOk: boolean | null = null;
      if (db.available) {
        try {
          await db.execute('SELECT 1 FROM system_audit_logs LIMIT 1');
          schemaOk = true;
        } catch { schemaOk = false; }
      }
      return json({
        available: true,
        version: APP_VERSION,
        klines: { asset: probeAsset, source: klinesSource, candles: klinesCount, latencyMs: klinesMs, error: klinesError },
        fx: { available: fxAvailable, configured: Boolean(env.TWELVEDATA_API_KEY), error: fxError, policy: 'EURUSD فقط با منبع FX رسمی — بدون کلید، سیگنال رسمی EURUSD متوقف است' },
        news: { events: newsCount, diag: newsDiag.slice(0, 6) },
        db: { available: db.available, migration004: schemaOk },
        checkedAt: Date.now(),
      });
    }

    if (url.pathname === '/api/calibration' && request.method === 'GET') {
      const model = await getLatestCalibration(env);
      return json({
        available: model !== null,
        model,
        note: model
          ? `کالیبراسیون فعال (${model.method} · آموزش روی ${model.nTrain} · holdout ${model.nHoldout}) — Brier ${model.metrics.brier} · ECE ${model.metrics.ece10}%`
          : 'مدل کالیبراسیون هنوز آموزش ندیده — POST مدیریتی /api/calibration با دادهٔ تسویه‌شده',
      });
    }

    if (url.pathname === '/api/calibration' && request.method === 'POST') {
      const adminToken = env.SIGNALS_ADMIN_TOKEN;
      if (!adminToken || request.headers.get('x-admin-token') !== adminToken) {
        return jsonCors({ available: false, error: 'Admin authorization required' }, 401, request);
      }
      if (!rateLimit(request, 'calibration', 3)) return jsonCors({ available: false, error: 'Rate limit exceeded' }, 429, request);
      const db = createTursoClient(env);
      if (!db.available) return jsonCors({ available: false, error: 'Turso secrets not configured' }, 503, request);
      try {
        const res = await db.execute(
          "SELECT confidence, candle_close_time, asset_id, tf FROM signal_records WHERE status IN ('WIN','LOSS') ORDER BY candle_close_time DESC LIMIT 5000"
        );
        const samples: CalibrationSample[] = res.rows.map((row) => ({
          score: Number(row.confidence),
          win: String(row.status) === 'WIN',
          asset: String(row.asset_id),
          tf: String(row.tf ?? '5m'),
          ts: Number(row.candle_close_time),
        }));
        // دادهٔ تسویه‌شدهٔ واقعی فقط — بدون دادهٔ ساختگی (§22 مأموریت)
        const model = fitCalibration(samples, { temporalSplit: true });
        if (!model) return jsonCors({ available: false, error: 'نمونهٔ کافی برای آموزش وجود ندارد' }, 400, request);
        const id = `${model.version}:${model.trainedAt}`;
        await db.execute(
          'INSERT OR REPLACE INTO calibration_models (id, model, method, n_train, n_holdout, brier, log_loss, ece10, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
          [id, JSON.stringify(model), model.method, model.nTrain, model.nHoldout, model.metrics.brier, model.metrics.logLoss, model.metrics.ece10, Date.now()]
        );
        ctx.waitUntil(auditLog(env, 'admin', 'calibration-train', `${model.method} n=${model.nTrain}/${model.nHoldout} brier=${model.metrics.brier}`));
        return jsonCors({ available: true, model }, 200, request);
      } catch (e) {
        return jsonCors({ available: false, error: (e as Error).message }, 503, request);
      }
    }

    if (url.pathname === '/api/monitoring') {
      const db = createTursoClient(env);
      if (!db.available) return json({ available: false, note: 'Turso secrets not configured' });
      try {
        const limit = Math.min(1000, Math.max(50, Number(url.searchParams.get('limit') ?? '300')));
        const res = await db.execute(
          'SELECT id, issued_at, candle_open_time, candle_close_time, asset_id, asset_label, direction, confidence, entry_price, entry_quote, close_price, status, settle_source, settle_quality, decimals, tf, reasons FROM signal_records ORDER BY candle_close_time DESC LIMIT ' + limit
        );
        const records = (res.rows as Record<string, unknown>[]).map(reconcileWireRow).map((row) => ({
          id: String(row.id), issuedAt: Number(row.issued_at), candleCloseTime: Number(row.candle_close_time),
          status: String(row.status),
        }));
        const shaped = records.map((r) => ({ id: r.id, issuedAt: r.issuedAt, candleCloseTime: r.candleCloseTime, status: r.status })) as unknown as import('../src/types/trading').SignalRecord[];
        const report = computeMonitoring(shaped, { recentWindow: 30 });
        return json({ available: true, report });
      } catch (e) {
        return json({ available: false, error: (e as Error).message }, 503);
      }
    }

    if (url.pathname === '/api/backtest' && request.method === 'POST') {
      const adminToken = env.SIGNALS_ADMIN_TOKEN;
      if (!adminToken || request.headers.get('x-admin-token') !== adminToken) {
        return jsonCors({ available: false, error: 'Admin authorization required' }, 401, request);
      }
      if (!rateLimit(request, 'backtest', 6)) return jsonCors({ available: false, error: 'Rate limit exceeded' }, 429, request);
      try {
        const body = (await request.json()) as { symbol?: string; tf?: string; lookback?: number; mode?: string; purge?: number; embargo?: number };
        const symbol = body.symbol && BINANCE_SYMBOLS[body.symbol] ? body.symbol : 'BTCUSDT';
        const tfKey = (['5m', '15m'].includes(body.tf ?? '') ? body.tf : '5m') as keyof typeof TF_MAP;
        const binanceSymbol = isFxAsset(symbol) ? null : BINANCE_SYMBOLS[symbol];
        const candles = isFxAsset(symbol)
          ? await fetchFxKlines(env, tfKey, 1000) // v4.0.1: بک‌تست به ۱۰۰۰ کندل نیاز دارد (warmup 220 + پنجرهٔ ارزیابی)
          : (await fetchKlinesChain(binanceSymbol!, binanceSymbol!.replace(/USDT$/, '') + '-USDT', tfKey, 1000)).candles;
        const assetCfg = { id: symbol, decimals: 5 } as unknown as Parameters<typeof runWalkForwardBacktest>[0];
        const result = runWalkForwardBacktest(assetCfg, candles, {
          lookback: Math.min(300, Math.max(40, Number(body.lookback ?? 110))),
          mode: body.mode === 'rolling' || body.mode === 'expanding' ? body.mode : 'single-pass',
          purge: Math.max(0, Number(body.purge ?? 1)),
          embargo: Math.max(0, Number(body.embargo ?? 0)),
          warmup: 220,
        });
        ctx.waitUntil(auditLog(env, 'admin', 'backtest-run', `${symbol} ${tfKey} → ${result ? `${result.evaluated} trades ${result.hitRatePct}%` : 'null'}`));
        return jsonCors({ available: result !== null, result }, 200, request);
      } catch (e) {
        return jsonCors({ available: false, error: (e as Error).message }, 503, request);
      }
    }

    if (url.pathname === '/api/schema' && request.method === 'POST') {
      const adminToken = env.SIGNALS_ADMIN_TOKEN;
      if (!adminToken || request.headers.get('x-admin-token') !== adminToken) {
        return jsonCors({ available: false, error: 'Admin authorization required' }, 401, request);
      }
      if (!rateLimit(request, 'schema', 2)) return jsonCors({ available: false, error: 'Rate limit exceeded' }, 429, request);
      try {
        const r = await runSchemaMigrations(env);
        ctx.waitUntil(auditLog(env, 'admin', 'schema-migrate', `applied=${r.applied.length} skipped=${r.skipped.length}`));
        return jsonCors({ available: true, ...r }, 200, request);
      } catch (e) {
        return jsonCors({ available: false, error: (e as Error).message }, 503, request);
      }
    }

    if (url.pathname === '/api/health') {
      const db = createTursoClient(env);
      return json({
        ok: true,
        service: 'quant-oracle',
        version: APP_VERSION,
        db: db.available,
        // v4.0.0 — Quant Oracle 4: Data Quality · Regime · MTF · Decision Engine ۱۲مرحله‌ای ·
        // Calibration · Walk-Forward Purged · Monte Carlo · Net Performance · Strategy Lab ·
        // Monitoring · FX-policy · Rate limit · Audit log
        gates: [
          'circuit-breaker', 'news-blocker', 'news-impact', 'btc-shock',
          'timer-direction', 'choppiness', 'wick-body', 'atr-gate', 'crowded-setup-70',
          'order-book-imbalance', 'cvd', 'dynamic-weights', 'backtest-winrate', 'walk-forward',
          'accuracy-circuit',
          // v4.0.0
          'data-quality', 'market-regime', 'mtf-confirmation', 'decision-engine-12',
          'probability-calibration', 'walk-forward-purged', 'monte-carlo', 'net-performance',
          'strategy-lab', 'performance-monitoring', 'fx-settlement-policy',
          'rate-limiting', 'audit-log', 'tamper-guard',
        ],
      });
    }

    // مسیرهای دیگر: از Assets (اسپا) سرو می‌شود
    return fetch(request);
  },
};

export default worker;
