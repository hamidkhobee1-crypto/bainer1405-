/**
 * واکشی فیکسچر تاریخی واقعی برای Replay قابل‌تکرار (بدون دادهٔ مصنوعی)
 * اجرا: npx tsx scripts/fetch_fixtures.ts
 * خروجی: tests/fixtures/replay_<symbol>_<tf>.json
 *
 * نکتهٔ EURUSDT: فقط به‌عنوان شاهد مبنای نسخهٔ 3.0.1 (تسویهٔ تقریبی) نگه داشته
 * می‌شود؛ در نسخهٔ 4.0.0 تسویهٔ EURUSD با دادهٔ Binance ممنوع است.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));

interface Candle { time: number; open: number; high: number; low: number; close: number; volume: number }

const ENDPOINTS = ['https://data-api.binance.vision', 'https://api.binance.com'];

async function fetchKlines(symbol: string, interval: string, limit: number): Promise<Candle[]> {
  let lastErr: unknown = null;
  for (const base of ENDPOINTS) {
    try {
      const url = `${base}/api/v3/klines?symbol=${symbol}&interval=${interval}&limit=${limit}`;
      const res = await fetch(url, { signal: AbortSignal.timeout(15000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const raw = (await res.json()) as Array<[number, string, string, string, string, string]>;
      if (!Array.isArray(raw) || raw.length < 400) throw new Error('short payload');
      return raw.map((r) => ({
        time: Number(r[0]), open: Number(r[1]), high: Number(r[2]),
        low: Number(r[3]), close: Number(r[4]), volume: Number(r[5]),
      }));
    } catch (e) { lastErr = e; }
  }
  throw lastErr ?? new Error('all endpoints failed');
}

const PLAN: Array<{ symbol: string; tf: string; limit: number }> = [
  { symbol: 'BTCUSDT', tf: '5m', limit: 1000 },
  { symbol: 'ETHUSDT', tf: '5m', limit: 1000 },
  { symbol: 'SOLUSDT', tf: '5m', limit: 1000 },
  { symbol: 'DOGEUSDT', tf: '5m', limit: 1000 },
  { symbol: 'XRPUSDT', tf: '5m', limit: 1000 },
  { symbol: 'BTCUSDT', tf: '15m', limit: 1000 },
  { symbol: 'ETHUSDT', tf: '15m', limit: 1000 },
  { symbol: 'EURUSDT', tf: '5m', limit: 1000 }, // فقط شاهد مبنا — سیگنال رسمی 4.0.0 با این داده ممنوع است
];

async function main() {
  const outDir = join(here, '..', 'tests', 'fixtures');
  mkdirSync(outDir, { recursive: true });
  const manifest: Array<Record<string, unknown>> = [];
  for (const job of PLAN) {
    const candles = await fetchKlines(job.symbol, job.tf, job.limit);
    const file = `replay_${job.symbol}_${job.tf}.json`;
    const payload = {
      symbol: job.symbol,
      tf: job.tf,
      fetchedAt: new Date().toISOString(),
      firstOpen: candles[0].time,
      lastOpen: candles[candles.length - 1].time,
      count: candles.length,
      candles,
    };
    writeFileSync(join(outDir, file), JSON.stringify(payload));
    manifest.push({ file, symbol: job.symbol, tf: job.tf, count: candles.length, firstOpen: candles[0].time, lastOpen: candles[candles.length - 1].time });
    console.log(`SAVED ${file}: ${candles.length} candles (${new Date(candles[0].time).toISOString()} → ${new Date(candles[candles.length - 1].time).toISOString()})`);
  }
  writeFileSync(join(outDir, 'manifest.json'), JSON.stringify({ fetchedAt: new Date().toISOString(), source: 'binance_vision', series: manifest }, null, 2));
  console.log(`manifest.json written (${manifest.length} series)`);
}

main().catch((e) => { console.error('FETCH FAILED:', e); process.exit(1); });
