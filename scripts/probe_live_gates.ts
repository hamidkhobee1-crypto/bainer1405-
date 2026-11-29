/**
 * probe_live_gates.ts — تشخیص زندهٔ «چرا هنوز WAIT؟» روی زنجیرهٔ کامل runDecision (v2.8.0)
 *
 * اجرا: npx tsx scripts/probe_live_gates.ts
 *
 * دقیقاً همان مسیر زندهٔ اپ: کندل‌ها (پروکسی Worker → مستقیم بایننس)، HTF، دفتر سفارشات،
 * CVD، تقویم خبر (با سشن‌محورِ v2.8.0) و کندل BTC → runDecision برای همهٔ دارایی‌ها.
 *
 * خروجی: توزیع نهایی CALL/PUT/WAIT + هیستوگرام عامل غالب WAIT + فهرست سیگنال‌های فعال.
 * این اسکریپت فقط می‌خواند — هیچ پارامتری را تغییر نمی‌دهد.
 */
import { runDecision, type DecisionOutcome } from '../src/engine/gatekeeper';
import { getSessionStatus } from '../src/engine/quantEngine';
import type { CalendarEvent } from '../src/services/historyApi';
import { ASSETS } from '../src/constants/assets';
import type { AssetConfig, Candle, SignalDirection } from '../src/types/trading';

const BASE = 'https://bainri-apshn-koi-2.hamid-khobee1.workers.dev';

async function getJson<T>(url: string, timeoutMs = 9000): Promise<T> {
  const res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
  if (!res.ok) throw new Error(`HTTP ${res.status} ${url}`);
  return (await res.json()) as T;
}

async function fetchDirectCandles(symbol: string, tf: string): Promise<Candle[] | null> {
  try {
    const rows = await getJson<unknown[]>(
      `https://data-api.binance.vision/api/v3/klines?symbol=${encodeURIComponent(symbol)}&interval=${tf}&limit=220`
    );
    if (!Array.isArray(rows) || rows.length < 60) return null;
    return rows.map((r) => {
      const row = r as [string, string, string, string, string, string];
      return {
        time: Number(row[0]), open: Number(row[1]), high: Number(row[2]),
        low: Number(row[3]), close: Number(row[4]), volume: Number(row[5]),
      };
    });
  } catch {
    return null;
  }
}

/** خوراک دو-مسیره: پروکسی Worker مثل مرورگر، اگر نشد مستقیم بایننس Vision */
async function fetchCandles(asset: AssetConfig, tf: string): Promise<Candle[] | null> {
  try {
    const payload = await getJson<{ candles?: Candle[] }>(
      `${BASE}/api/klines/${encodeURIComponent(asset.id)}?tf=${tf}`
    );
    const c = payload.candles;
    if (Array.isArray(c) && c.length >= 60) return c;
  } catch {
    // fallthrough to direct
  }
  return fetchDirectCandles(asset.binanceSymbol, tf);
}

interface DepthPayload {
  available?: boolean;
  source?: string;
  imbalance?: number;
  sellWall?: boolean;
  buyWall?: boolean;
}

async function fetchDepth(assetId: string): Promise<DepthPayload> {
  try {
    return await getJson<DepthPayload>(`${BASE}/api/depth?asset=${encodeURIComponent(assetId)}`);
  } catch {
    return { available: false };
  }
}

async function fetchCvd(binanceSymbol: string): Promise<{ available: boolean; deltaPct?: number; direction?: 'buy' | 'sell' | 'flat' }> {
  try {
    const rows = await getJson<unknown[]>(
      `https://data-api.binance.vision/api/v3/klines?symbol=${encodeURIComponent(binanceSymbol)}&interval=1m&limit=30`
    );
    if (!Array.isArray(rows) || rows.length < 10) return { available: false };
    let total = 0;
    let takerBuy = 0;
    for (const row of rows) {
      if (!Array.isArray(row)) continue;
      const vol = Number(row[5]);
      const buy = Number(row[9]);
      if (!Number.isFinite(vol) || !Number.isFinite(buy) || vol < 0) continue;
      total += vol;
      takerBuy += Math.min(buy, vol);
    }
    if (total <= 0) return { available: false };
    const deltaPct = ((takerBuy / total) * 100 - 50) * 2;
    return {
      available: true,
      deltaPct,
      direction: deltaPct > 4 ? 'buy' : deltaPct < -4 ? 'sell' : 'flat',
    };
  } catch {
    return { available: false };
  }
}

function dominantCause(out: DecisionOutcome): string {
  if (out.finalDirection !== 'WAIT') return '—';
  const first = out.gateBlocks[0];
  if (first) {
    if (first.includes('ترمز اضطراری')) return 'breaker';
    if (first.includes('خبر')) return 'news';
    if (first.includes('بیت‌کوین')) return 'btc-shock';
    if (first.includes('Choppiness')) return 'choppiness';
    if (first.includes('سایه')) return 'wick-body';
    if (first.includes('ATR')) return 'atr-gate';
    if (first.includes('دیوار فروش')) return 'sell-wall';
    if (first.includes('دیوار خرید')) return 'buy-wall';
    if (first.includes('عدم تعادل')) return 'imbalance';
    if (first.includes('CVD')) return 'cvd';
    if (first.includes('هم‌پوشانی')) return 'crowded>=70';
    return 'other-gate';
  }
  const ti = out.thresholdInfo;
  if (!ti) return 'engine-wait';
  if (ti.hardBlocked) return `engine:${ti.hardBlockKind}`;
  if (ti.proposedDirection !== 'WAIT') return 'engine:conf-gap';
  if (ti.alignedLayers < ti.minLayersRequired) return 'engine:layers-gap';
  if (ti.scoreDiff < ti.minEdgeRequired) return 'engine:edge-gap';
  if (ti.confidence < ti.minConfRequired) return 'engine:conf-gap';
  return 'engine:setup-quality';
}

function shortDir(d: SignalDirection): string {
  return d === 'CALL' ? 'CALL' : d === 'PUT' ? 'PUT' : 'WAIT';
}

async function main() {
  const session = getSessionStatus(new Date());
  console.log(`==== PROBE LIVE GATES — ${new Date().toISOString()} ====`);
  console.log(
    `سشن: ${session.sessionName} · minConf=${session.minConfidence} · minEdge=${session.minEdge} · layers=${session.minAlignedLayers}`
  );

  let news: CalendarEvent[] = [];
  try {
    const payload = await getJson<{ available?: boolean; events?: CalendarEvent[] }>(`${BASE}/api/news`);
    news = payload.events ?? [];
  } catch {
    console.log('اخبار: در دسترس نیست (fail-open)');
  }
  console.log(`اخبار: ${news.length} رخداد (سشن‌محور v2.8.0 فعال)`);

  const btcCandles = await fetchCandles((ASSETS.find((a) => a.id === 'BTCUSDT') as AssetConfig), '5m');
  console.log(`کندل BTC: ${btcCandles ? btcCandles.length : 0}`);

  const assets = ASSETS;
  const outcomes: Array<{ asset: string; out: DecisionOutcome }> = [];

  const BATCH = 5;
  for (let i = 0; i < assets.length; i += BATCH) {
    const batch = assets.slice(i, i + BATCH);
    const results = await Promise.all(
      batch.map(async (asset) => {
        const candles = await fetchCandles(asset, '5m');
        if (!candles) return { asset, candles: null as Candle[] | null };
        const [c15, c1h, c1m, depth, cvd] = await Promise.all([
          fetchCandles(asset, '15m'),
          fetchCandles(asset, '1h'),
          fetchCandles(asset, '1m'),
          fetchDepth(asset.id),
          fetchCvd(asset.binanceSymbol),
        ]);
        return { asset, candles, c15, c1h, c1m, depth, cvd };
      })
    );

    for (const r of results) {
      if (!r.candles) {
        console.log(`  ⚠ ${r.asset.id}: هیچ خوراکی در دسترس نیست — رد شد`);
        continue;
      }
      const rr = r as typeof r & {
        c15?: Candle[] | null; c1h?: Candle[] | null; c1m?: Candle[] | null;
        depth?: DepthPayload;
        cvd?: { available: boolean; deltaPct?: number; direction?: 'buy' | 'sell' | 'flat' };
      };
      const d = rr.depth ?? { available: false };
      const out = runDecision(r.asset, {
        candles5m: r.candles,
        primaryTf: '5m',
        candles1m: rr.c1m ?? undefined,
        candles15m: rr.c15 ?? undefined,
        candles1h: rr.c1h ?? undefined,
        btcCandles: btcCandles ?? undefined,
        depth: d.available
          ? {
              available: true,
              source: d.source,
              imbalance: d.imbalance,
              sellWall: d.sellWall,
              buyWall: d.buyWall,
            }
          : { available: false },
        cvd: rr.cvd ?? { available: false },
        news,
        layerStats: {},
        nowMs: Date.now(),
      }, true);
      outcomes.push({ asset: r.asset.id, out });
    }
  }

  const n = outcomes.length;
  const calls = outcomes.filter((o) => o.out.finalDirection === 'CALL').length;
  const puts = outcomes.filter((o) => o.out.finalDirection === 'PUT').length;
  const waits = n - calls - puts;

  console.log('\n────────── توزیع نهایی (زنجیرهٔ کامل زنده) ──────────');
  console.log(`CALL: ${calls} · PUT: ${puts} · WAIT: ${waits} (از ${n} دارایی)`);

  console.log('\n── عامل غالب WAIT ──');
  const causes: Record<string, number> = {};
  for (const o of outcomes) {
    if (o.out.finalDirection !== 'WAIT') continue;
    const c = dominantCause(o.out);
    causes[c] = (causes[c] ?? 0) + 1;
  }
  for (const [c, k] of Object.entries(causes).sort((a, b) => b[1] - a[1])) {
    console.log(`  ${c.padEnd(22)} ${k}`);
  }

  console.log('\n── سیگنال‌های فعال همین لحظه ──');
  for (const o of outcomes) {
    if (o.out.finalDirection !== 'WAIT') {
      console.log(`  ${o.asset.padEnd(10)} ${shortDir(o.out.finalDirection)} conf=${o.out.confidence} overlap=${o.out.overlapScore}`);
    }
  }

  console.log('\n── نزدیک‌ترین WAITها (۶ نمونه) ──');
  const waitsSorted = outcomes
    .filter((o) => o.out.finalDirection === 'WAIT')
    .sort((a, b) => b.out.overlapScore - a.out.overlapScore)
    .slice(0, 6);
  for (const o of waitsSorted) {
    console.log(`  ${o.asset.padEnd(10)} overlap=${o.out.overlapScore} · عامل: ${dominantCause(o.out)} · ${(o.out.gateBlocks[0] ?? 'موتور').slice(0, 70)}`);
  }
}

main().catch((e) => {
  console.error('PROBE LIVE GATES FAILED:', e);
  process.exit(1);
});
