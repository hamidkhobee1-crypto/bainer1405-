/**
 * probe_engine_calibration.ts — کالیبراسیون دور دوم: گیت‌های داخلی موتور (v2.9.0)
 *
 * اجرا: npx tsx scripts/probe_engine_calibration.ts
 *
 * پرسش: شرط‌های AND هفت‌جزئی صدور (layers/conf/edge + بلوک‌های سخت داخلی)
 * کدام‌یک «قدرت تشخیص» واقعی دارند؟ برای هر سیگنال خام (روی کندل بسته‌شدهٔ تاریخی)
 * عاملِ غالب WAIT با thresholdInfo/reason[0] طبقه‌بندی و برد واقعی همان کندل هدف
 * سنجیده می‌شود:
 *
 *   برد ردیف‌های «فقط لایهٔ کم» (aligned=2) در برابر برد «پاس کامل» (3-4 لایه)
 *   برد «بلوک نوسان» در برابر پاس · برد BBW/SR/فلت در برابر پاس · باند اطمینان/ادج
 *
 * معیار از پیش‌تعریف‌شدهٔ بازکردن شرط (سخت‌گیرانه و شفاف):
 *   n ≥ 120 و برد سبد بلوکی ≥ برد پاس − 3 واحد درصد
 * این اسکریپت فقط می‌خواند — هیچ پارامتری را تغییر نمی‌دهد.
 */
import { runQuantEngine } from '../src/engine/quantEngine';
import { judgeSignal } from '../src/engine/settlement';
import { ASSET_MAP } from '../src/constants/assets';
import type { AssetConfig, Candle } from '../src/types/trading';

const PROBE_ASSETS = [
  'BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'XRPUSDT', 'DOGEUSDT', 'BCHUSDT',
  'AVAXUSDT', 'LINKUSDT', 'SANDUSDT', 'PEPEUSDT', 'ATOMUSDT', 'ARBUSDT',
] as const;

const LIMIT = 1000;
const MIN_HISTORY = 220;

type Kind =
  | 'pass'
  | 'hb:volatility' | 'hb:bbw-anomaly' | 'hb:rsi-extreme' | 'hb:sr-meanrev'
  | 'hb:ob-os-chase' | 'hb:ob-os-unconfirmed' | 'hb:flat-magnet' | 'hb:exhaustion' | 'hb:live-chase'
  | 'f:counter-unconfirmed' | 'f:sideways-edge' | 'f:fastmom'
  | 'gap:layers' | 'gap:edge' | 'gap:conf' | 'thr:thresholding' | 'other';

interface Row {
  kind: Kind;
  win: 0 | 1;
  tie: boolean;
  aligned: number;
  minLayers: number;
  conf: number;
  minConf: number;
  edge: number;
  minEdge: number;
}

function classify(base: ReturnType<typeof runQuantEngine>): Kind {
  const ti = base.thresholdInfo;
  const reason0 = base.reasons[0] ?? '';
  if (base.direction !== 'WAIT') return 'pass';
  if (ti?.hardBlocked && ti.hardBlockKind) return `hb:${ti.hardBlockKind}` as Kind;
  if (ti && ti.proposedDirection !== 'WAIT') return 'thr:thresholding';
  if (reason0.includes('واگرایی مومنتوم')) return 'f:fastmom';
  if (reason0.includes('خلاف روند بدون تایید')) return 'f:counter-unconfirmed';
  if (reason0.includes('بازار رنج تنها سیگنال بازگشتی')) return 'f:sideways-edge';
  if (ti && ti.alignedLayers < ti.minLayersRequired) return 'gap:layers';
  if (ti && ti.scoreDiff < ti.minEdgeRequired) return 'gap:edge';
  if (ti && ti.confidence < ti.minConfRequired) return 'gap:conf';
  return 'other';
}

function bucket(title: string, rows: Row[], pick: (r: Row) => string, keys: string[]) {
  console.log(`\n── ${title} ──`);
  for (const k of keys) {
    const sub = rows.filter((r) => pick(r) === k && !r.tie);
    const n = sub.length;
    if (n === 0) { console.log(`  ${k.padEnd(26)} n=0`); continue; }
    const w = sub.reduce((a, r) => a + r.win, 0);
    const wr = (w / n) * 100;
    const ci = 1.96 * Math.sqrt((wr / 100 * (1 - wr / 100)) / n) * 100;
    console.log(`  ${k.padEnd(26)} n=${String(n).padStart(5)} برد=${wr.toFixed(1).padStart(5)}% ±${ci.toFixed(1)}`);
  }
}

async function main() {
  console.log(`==== PROBE ENGINE CALIBRATION — ${new Date().toISOString()} ====`);
  const all: Row[] = [];

  for (const id of PROBE_ASSETS) {
    const asset = ASSET_MAP[id] as AssetConfig;
    let candles: Candle[] = [];
    try {
      const res = await fetch(
        `https://data-api.binance.vision/api/v3/klines?symbol=${asset.binanceSymbol}&interval=5m&limit=${LIMIT}`
      );
      const raw = (await res.json()) as unknown[];
      candles = raw.map((r) => {
        const row = r as [string, string, string, string, string, string];
        return {
          time: Number(row[0]), open: Number(row[1]), high: Number(row[2]),
          low: Number(row[3]), close: Number(row[4]), volume: Number(row[5]),
        };
      });
    } catch (e) {
      console.log(`⚠ ${id}: خوراک در دسترس نیست — ${(e as Error).message}`);
      continue;
    }
    if (candles.length < MIN_HISTORY + 50) { console.log(`⚠ ${id}: کندل ناکافی`); continue; }

    let emitted = 0;
    for (let i = MIN_HISTORY; i < candles.length - 1; i++) {
      const slice = candles.slice(0, i + 1);
      const base = runQuantEngine(asset, slice, 'binance', false);
      const candidateDir = base.direction === 'WAIT'
        ? (base.callScore >= base.putScore ? 'CALL' : 'PUT')
        : base.direction;
      const ti = base.thresholdInfo;
      const kind = classify(base);
      const verdict = judgeSignal(candidateDir, candles[i].close, candles[i + 1].close, asset.decimals);
      all.push({
        kind,
        win: verdict.status === 'WIN' ? 1 : 0,
        tie: verdict.status === 'TIE',
        aligned: ti?.alignedLayers ?? 0,
        minLayers: ti?.minLayersRequired ?? 0,
        conf: ti?.confidence ?? base.confidence,
        minConf: ti?.minConfRequired ?? 0,
        edge: ti?.scoreDiff ?? Math.abs(base.callScore - base.putScore),
        minEdge: ti?.minEdgeRequired ?? 0,
      });
      if (base.direction !== 'WAIT') emitted++;
    }
    const settledRows = all.filter((r) => !r.tie);
    console.log(`${asset.id.replace('USDT', '').padEnd(6)} سیگنال خام موتور: ${emitted}`);
  }

  const settled = all.filter((r) => !r.tie);
  const wins = settled.reduce((a, r) => a + r.win, 0);
  console.log(`\nمجموع: ${all.length} ردیف (${settled.length} تسویه‌شده · برد کل ${(wins / Math.max(1, settled.length) * 100).toFixed(1)}%)`);

  const kinds = Array.from(new Set(all.map((r) => r.kind)));
  bucket('قدرت تشخیص هر شرط — برد واقعی سبد', all, (r) => r.kind, kinds);

  bucket('لایه‌های هم‌سو — ردیف‌های «فقط لایهٔ کم»', all.filter((r) => r.kind === 'gap:layers'),
    (r) => `aligned=${r.aligned}`, ['aligned=0', 'aligned=1', 'aligned=2', 'aligned=3']);
  bucket('لایه‌های هم‌سو — «پاس کامل»', all.filter((r) => r.kind === 'pass'),
    (r) => `aligned=${r.aligned}`, ['aligned=3', 'aligned=4']);

  bucket('باند اطمینان — ردیف‌های «فقط اطمینان کم»', all.filter((r) => r.kind === 'gap:conf'),
    (r) => (r.conf < 58 ? 'conf<58' : r.conf < 64 ? 'conf 58-63' : 'conf 64+'),
    ['conf<58', 'conf 58-63', 'conf 64+']);

  bucket('باند ادج — ردیف‌های «فقط ادج کم»', all.filter((r) => r.kind === 'gap:edge'),
    (r) => (r.edge < 8 ? 'edge<8' : r.edge < 11 ? 'edge 8-10' : 'edge 11+'),
    ['edge<8', 'edge 8-10', 'edge 11+']);

  bucket('بلوک نوسان — تفکیک', all.filter((r) => r.kind === 'hb:volatility'),
    () => 'volatility-blocked', ['volatility-blocked']);

  console.log('\nمعیار بازکردن: n ≥ 120 و برد سبد بلوکی ≥ برد پاس − 3pp');
}

main().catch((e) => {
  console.error('PROBE ENGINE CALIBRATION FAILED:', e);
  process.exit(1);
});
