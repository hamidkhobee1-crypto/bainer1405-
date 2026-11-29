/**
 * probe_gate_calibration.ts — کالیبراسیون داده‌محور گیت‌های کانتکستی (v2.8.0)
 *
 * اجرا: npx tsx scripts/probe_gate_calibration.ts
 *
 * سؤال: هر دروازهٔ کانتکستی چقدر «قدرت تشخیص» واقعی دارد؟
 * برای هر سیگنالی که موتور خام صادر می‌کند (CALL/PUT)، گیت‌های قابل‌بازسازی تاریخی
 * (MTF از کندل‌های ۱۵m/۱h · شوک BTC از کندل ۵m بیت‌کوین · چاپینس/ADX/سایه/ATR/هم‌پوشانی)
 * را روی همان لحظه اعمال می‌کنیم و نرخ برد واقعی هر سبد را می‌سنجیم:
 *
 *   برد سیگنال‌هایی که گیت MTF پاس می‌کنند  ← در برابر  →  برد سیگنال‌هایی که MTF بلوک می‌کند
 *   برد با شوک BTC هم‌جهت ← در برابر → برد با شوک مخالف / بدون شوک
 *   برد گیت‌های کندلی (chop/adx/...) قبولی ← در برابر → بلوکی
 *
 * اگر بردِ بلوک‌شده‌ها تفاوت معنادار نداشته باشد، آن گیت ارزش تشخیصی ندارد و باید باز شود.
 * این اسکریپت فقط می‌خواند — هیچ پارامتری را تغییر نمی‌دهد.
 */
import { runQuantEngine } from '../src/engine/quantEngine';
import {
  averageDirectionalIndex,
  btcRecentMovePct,
  choppinessIndex,
  emaSlope,
  isChoppyMarket,
  mtfVerdict,
  wickToBodyExcessive,
  atrGateVerdict,
} from '../src/engine/filters';
import { judgeSignal } from '../src/engine/settlement';
import { ASSET_MAP } from '../src/constants/assets';
import type { AssetConfig, Candle } from '../src/types/trading';

const PROBE_ASSETS = [
  'BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'XRPUSDT', 'DOGEUSDT', 'BCHUSDT',
  'AVAXUSDT', 'LINKUSDT', 'SANDUSDT', 'PEPEUSDT', 'ATOMUSDT', 'ARBUSDT',
] as const;

const LIMIT = 1000; // ۵m: ~۳.۵ روز · ۱۵m: ~۱۰ روز · ۱h: ~۴۱ روز
const MIN_HISTORY = 220;

interface Row {
  win: 0 | 1;
  tie: boolean;
  mtfPass: boolean;
  chopBlocked: boolean;
  adxBlocked: boolean;
  wickBlocked: boolean;
  atrBlocked: boolean;
  overlapPass: boolean;
  overlapScore: number;
  btcMovePct: number | null;
}

function bucket(title: string, rows: Row[], pick: (r: Row) => string, keys: string[]) {
  console.log(`\n── ${title} ──`);
  for (const k of keys) {
    const sub = rows.filter((r) => pick(r) === k && !r.tie);
    const n = sub.length;
    if (n === 0) { console.log(`  ${k.padEnd(18)} n=0`); continue; }
    const w = sub.reduce((a, r) => a + r.win, 0);
    const wr = ((w / n) * 100).toFixed(1);
    const ci = Math.round(1.96 * Math.sqrt((w / n) * (1 - w / n) / n) * 100);
    console.log(`  ${k.padEnd(18)} n=${String(n).padStart(4)} برد=${wr.padStart(5)}% ±${ci}`);
  }
}

const END_MS = process.argv[2] ? Number(process.argv[2]) : null;

async function fetchKlines(symbol: string, interval: string, limit = LIMIT): Promise<Candle[]> {
  const url = `https://data-api.binance.vision/api/v3/klines?symbol=${symbol}&interval=${interval}&limit=${limit}${END_MS ? `&endTime=${END_MS}` : ''}`;
  const res = await fetch(url, { signal: AbortSignal.timeout(15000) });
  if (!res.ok) throw new Error(`${symbol} ${interval}: HTTP ${res.status}`);
  const rows = (await res.json()) as unknown[][];
  return rows.map((r) => ({
    time: Number(r[0]), open: Number(r[1]), high: Number(r[2]),
    low: Number(r[3]), close: Number(r[4]), volume: Number(r[5]),
  }));
}

interface AssetData { c5: Candle[]; c15: Candle[]; c1h: Candle[] }

async function loadAsset(assetId: string, btcC5: Candle[]): Promise<{ asset: AssetConfig; rows: Row[] } | null> {
  const asset = (ASSET_MAP as Record<string, AssetConfig>)[assetId];
  if (!asset) return null;
  let data: AssetData;
  try {
    const [c5, c15, c1h] = await Promise.all([
      fetchKlines(assetId, '5m'),
      fetchKlines(assetId, '15m'),
      fetchKlines(assetId, '1h'),
    ]);
    data = { c5, c15, c1h };
  } catch (e) {
    console.log(`  ⚠ ${assetId}: خوراک ناموفق — ${(e as Error).message}`);
    return null;
  }

  const rows: Row[] = [];
  // اشاره‌گر مونوتونیک برای هم‌ترازی ۱۵m/۱h و BTC با زمان کندل ۵m
  let p15 = 0, p1h = 0, pBtc = 0;

  for (let i = MIN_HISTORY; i < data.c5.length - 1; i++) {
    const t = data.c5[i].time;
    while (p15 < data.c15.length && data.c15[p15].time + 900_000 <= t) p15++;
    while (p1h < data.c1h.length && data.c1h[p1h].time + 3_600_000 <= t) p1h++;
    while (pBtc < btcC5.length && btcC5[pBtc].time + 300_000 <= t) pBtc++;

    const slice = data.c5.slice(0, i + 1);
    const pred = runQuantEngine(asset, slice, 'binance', true);
    if (pred.direction !== 'CALL' && pred.direction !== 'PUT') continue;
    const candidate = pred.direction;

    // MTF روی آخرین کندل‌های «بسته‌شدهٔ» ۱۵m/۱h
    const pre15 = data.c15.slice(0, Math.max(0, p15));
    const pre1h = data.c1h.slice(0, Math.max(0, p1h));
    const mtf = mtfVerdict(pre15, pre1h, candidate);

    // شوک BTC
    const btcMove = btcRecentMovePct(btcC5.slice(0, Math.max(2, pBtc)));

    const next = data.c5[i + 1];
    const verdict = judgeSignal(candidate, data.c5[i].close, next.close, asset.decimals);

    const overlapScore = Math.max(pred.callScore, pred.putScore);
    rows.push({
      win: verdict.status === 'WIN' ? 1 : 0,
      tie: verdict.status === 'TIE',
      mtfPass: mtf.pass,
      chopBlocked: isChoppyMarket(slice),
      adxBlocked: (averageDirectionalIndex(slice) ?? 99) < 15,
      wickBlocked: wickToBodyExcessive(slice),
      atrBlocked: atrGateVerdict(slice, '5m') !== 'ok',
      overlapPass: overlapScore >= 80,
      overlapScore,
      btcMovePct: btcMove,
    });
  }
  return { asset, rows };
}

async function main() {
  console.log(`==== PROBE GATE CALIBRATION — ${new Date().toISOString()} ====`);
  const btcC5 = await fetchKlines('BTCUSDT', '5m');
  console.log(`BTC 5m: ${btcC5.length} کندل`);

  const all: Row[] = [];
  for (const a of PROBE_ASSETS) {
    const r = await loadAsset(a, btcC5);
    if (r) {
      const emitted = r.rows.length;
      const noTie = r.rows.filter((x) => !x.tie);
      const wr = noTie.length ? ((noTie.reduce((s, x) => s + x.win, 0) / noTie.length) * 100).toFixed(0) : '—';
      console.log(`${a.replace('USDT', '').padEnd(6)} سیگنال خام موتور: ${emitted} · برد ${wr}%`);
      all.push(...r.rows);
    }
  }

  const settled = all.filter((r) => !r.tie);
  const w = settled.reduce((s, r) => s + r.win, 0);
  console.log('------------------------------------------------------------');
  console.log(`مجموع: ${all.length} سیگنال خام (${settled.length} تسویه‌شده · برد ${(w / Math.max(1, settled.length) * 100).toFixed(1)}%)`);

  const btcKey = (r: Row) => {
    if (r.btcMovePct === null) return 'no-btc';
    if (Math.abs(r.btcMovePct) <= 0.5) return 'بدون شوک (≤۰٫۵٪)';
    return 'شوک (>۰٫۵٪)';
  };
  bucket('شوک بیت‌کوین — قدرت تشخیص', all, btcKey, ['بدون شوک (≤۰٫۵٪)', 'شوک (>۰٫۵٪)']);

  const btcDirKey = (r: Row) => {
    if (r.btcMovePct === null || Math.abs(r.btcMovePct) <= 0.5) return '—';
    // جهت رأی موتور در دسترس نیست در این ردیف؛ فقط بزرگی شوک
    return Math.abs(r.btcMovePct) > 1 ? 'شوک شدید (>۱٪)' : 'شوک ملایم (۰٫۵-۱٪)';
  };
  bucket('اندازهٔ شوک', all, btcDirKey, ['شوک ملایم (۰٫۵-۱٪)', 'شوک شدید (>۱٪)']);

  bucket('MTF — قدرت تشخیص', all, (r) => (r.mtfPass ? 'MTF پاس' : 'MTF بلوک'), ['MTF پاس', 'MTF بلوک']);
  bucket('چاپینس — قدرت تشخیص', all, (r) => (r.chopBlocked ? 'بلوک (رنج)' : 'پاس'), ['پاس', 'بلوک (رنج)']);
  bucket('ADX — قدرت تشخیص', all, (r) => (r.adxBlocked ? 'بلوک (<۱۵)' : 'پاس'), ['پاس', 'بلوک (<۱۵)']);
  bucket('سایه/بدنه — قدرت تشخیص', all, (r) => (r.wickBlocked ? 'بلوک' : 'پاس'), ['پاس', 'بلوک']);
  bucket('ATR — قدرت تشخیص', all, (r) => (r.atrBlocked ? 'بلوک' : 'پاس'), ['پاس', 'بلوک']);
  bucket('هم‌پوشانی ≥۸۰ — قدرت تشخیص', all, (r) => (r.overlapPass ? 'پاس (≥۸۰)' : 'بلوک (<۸۰)'), ['پاس (≥۸۰)', 'بلوک (<۸۰)']);

  const ovKey = (r: Row) =>
    r.overlapScore >= 80 ? '≥80'
      : r.overlapScore >= 70 ? '70-79'
      : r.overlapScore >= 60 ? '60-69'
      : r.overlapScore >= 50 ? '50-59'
      : r.overlapScore >= 40 ? '40-49'
      : '<40';
  bucket('نرخ برد بر حسب امتیاز هم‌پوشانی', all, ovKey, ['<40', '40-49', '50-59', '60-69', '70-79', '≥80']);

  const g0 = settled.filter((r) => !r.chopBlocked && !r.adxBlocked && !r.wickBlocked && !r.atrBlocked && r.mtfPass && r.overlapPass);
  if (g0.length) {
    const wg = g0.reduce((s, r) => s + r.win, 0);
    console.log(`\nسبد «همهٔ گیت‌های بازسازی‌شده پاس»: n=${g0.length} برد=${((wg / g0.length) * 100).toFixed(1)}%`);
  }
}

main().catch((e) => {
  console.error('PROBE GATE CALIBRATION FAILED:', e);
  process.exit(1);
});
