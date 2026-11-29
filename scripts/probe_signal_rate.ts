/**
 * probe_signal_rate.ts — تشخیص داده‌محور «چرا فقط WAIT؟» (v2.7.0)
 *
 * اجرا: npx tsx scripts/probe_signal_rate.ts
 *
 * موتور را روی کندل‌های بسته‌شدهٔ واقعی بایننس اجرا می‌کند و گزارش می‌دهد:
 *   ۱) نرخ صدور سیگنال (CALL/PUT) به ازای هر ارز و هر لحظهٔ اسکن
 *   ۲) نرخ برد سیگنال‌های صادرشده (تسویهٔ واقعی کندل بعدی)
 *   ۳) تفکیک عامل WAIT (بلوک سخت / لایه / لبه / اطمینان / کیفیت ستاپ / سربار نوسان)
 *
 * این اسکریپت فقط خواندنی است — هیچ پارامتری را تغییر نمی‌دهد.
 */
import { runQuantEngine } from '../src/engine/quantEngine';
import { ASSET_MAP } from '../src/constants/assets';
import type { AssetConfig, Candle } from '../src/types/trading';

const PROBE_ASSETS = [
  'BTCUSDT',
  'ETHUSDT',
  'SOLUSDT',
  'XRPUSDT',
  'DOGEUSDT',
  'BCHUSDT',
  'AVAXUSDT',
  'LINKUSDT',
  'SANDUSDT',
  'PEPEUSDT',
  'ATOMUSDT',
  'ARBUSDT',
] as const;

const LIMIT = 500; // ~41 ساعت کندل ۵ دقیقه‌ای
const MIN_HISTORY = 150;

interface Bucket {
  actionable: number;
  wait: number;
  wins: number;
  losses: number;
  ties: number;
  modes: Record<string, number>;
}

/** v2.7.0 — شناسنامهٔ هر سیگنال برای تحلیل سبد برد */
interface SignalRow {
  win: 0 | 1;
  tie: boolean;
  confidence: number;
  alignedLayers: number;
  scoreDiff: number;
  sessionOptimal: boolean;
  direction: 'CALL' | 'PUT';
}

function classifyWait(pred: ReturnType<typeof runQuantEngine>): string {
  const ti = pred.thresholdInfo;
  if (!ti) return 'no-info';
  if (ti.hardBlocked) return ti.hardBlockKind ?? 'hard-block';
  if (ti.proposedDirection !== 'WAIT') {
    if (pred.volatilityBlocked) return 'vol-override';
    if (ti.confidence < ti.effectiveThreshold) return 'confidence-gap';
    return 'other';
  }
  if (ti.alignedLayers < ti.minLayersRequired) return 'layers-gap';
  if (ti.scoreDiff < ti.minEdgeRequired) return 'edge-gap';
  if (ti.confidence < ti.minConfRequired) return 'confidence-gap';
  return 'setup-quality';
}

async function fetchKlines(symbol: string): Promise<Candle[]> {
  const url = `https://api.binance.com/api/v3/klines?symbol=${symbol}&interval=5m&limit=${LIMIT}`;
  const res = await fetch(url, { signal: AbortSignal.timeout(15000) });
  if (!res.ok) throw new Error(`${symbol}: HTTP ${res.status}`);
  const rows = (await res.json()) as unknown[][];
  return rows.map((r) => ({
    time: Number(r[0]),
    open: Number(r[1]),
    high: Number(r[2]),
    low: Number(r[3]),
    close: Number(r[4]),
    volume: Number(r[5]),
  }));
}

async function probeAsset(
  assetId: string,
  signalRows: SignalRow[]
): Promise<Bucket & { asset: string }> {
  const asset = (ASSET_MAP as Record<string, AssetConfig>)[assetId];
  if (!asset) throw new Error(`unknown asset ${assetId}`);
  const candles = await fetchKlines(assetId);
  const b: Bucket = { actionable: 0, wait: 0, wins: 0, losses: 0, ties: 0, modes: {} };

  for (let i = MIN_HISTORY; i < candles.length - 1; i++) {
    const window = candles.slice(0, i + 1);
    const pred = runQuantEngine(asset, window, 'binance', true);
    if (pred.direction === 'CALL' || pred.direction === 'PUT') {
      b.actionable++;
      const entry = candles[i].close;
      const nextClose = candles[i + 1].close;
      const dir = pred.direction;
      const ti = pred.thresholdInfo;
      signalRows.push({
        tie: nextClose === entry,
        win: (dir === 'CALL' ? nextClose > entry : nextClose < entry) ? 1 : 0,
        confidence: pred.confidence,
        alignedLayers: ti?.alignedLayers ?? 0,
        scoreDiff: ti?.scoreDiff ?? 0,
        sessionOptimal: pred.isOptimalSession,
        direction: dir,
      });
      if (nextClose === entry) b.ties++;
      else {
        const isWin = dir === 'CALL' ? nextClose > entry : nextClose < entry;
        if (isWin) b.wins++;
        else b.losses++;
      }
    } else {
      b.wait++;
      const m = classifyWait(pred);
      b.modes[m] = (b.modes[m] ?? 0) + 1;
    }
  }
  return { ...b, asset: assetId.replace('USDT', '') };
}

function bucketReport(title: string, rows: SignalRow[], pick: (r: SignalRow) => string, keys: string[]) {
  console.log(`\n── ${title} ──`);
  for (const k of keys) {
    const sub = rows.filter((r) => pick(r) === k && !r.tie);
    const n = sub.length;
    if (n === 0) {
      console.log(`  ${k.padEnd(16)} n=0`);
      continue;
    }
    const w = sub.reduce((a, r) => a + r.win, 0);
    console.log(`  ${k.padEnd(16)} n=${String(n).padStart(4)} برد=${((w / n) * 100).toFixed(1)}%`);
  }
}

async function main() {
  const totals = { actionable: 0, wait: 0, wins: 0, losses: 0, ties: 0, modes: {} as Record<string, number> };
  const signalRows: SignalRow[] = [];
  const rows: string[] = [];

  const results = await Promise.all(PROBE_ASSETS.map((a) => probeAsset(a, signalRows)));

  for (const r of results) {
    const n = r.actionable + r.wait;
    const rate = n > 0 ? ((r.actionable / n) * 100).toFixed(1) : '—';
    const wr = r.wins + r.losses > 0 ? ((r.wins / (r.wins + r.losses)) * 100).toFixed(0) : '—';
    const modes = Object.entries(r.modes)
      .map(([k, v]) => `${k}:${v}`)
      .join(' ') || '—';
    rows.push(
      `${r.asset.padEnd(6)} سیگنال ${String(r.actionable).padStart(3)}/${n} (${rate}%) برد ${wr}% | WAIT: ${modes}`
    );
    totals.actionable += r.actionable;
    totals.wait += r.wait;
    totals.wins += r.wins;
    totals.losses += r.losses;
    totals.ties += r.ties;
    for (const [k, v] of Object.entries(r.modes)) totals.modes[k] = (totals.modes[k] ?? 0) + v;
  }

  const n = totals.actionable + totals.wait;
  const wr = totals.wins + totals.losses > 0 ? ((totals.wins / (totals.wins + totals.losses)) * 100).toFixed(1) : '—';
  console.log('================ PROBE SIGNAL RATE (v2.7.0) ================');
  console.log(rows.join('\n'));
  console.log('------------------------------------------------------------');
  console.log(
    `مجموع: ${totals.actionable}/${n} actionable (${((totals.actionable / n) * 100).toFixed(1)}%) · برد ${wr}% (${totals.wins}W/${totals.losses}L/${totals.ties}T)`
  );
  console.log('عامل‌های WAIT:', Object.entries(totals.modes).map(([k, v]) => `${k}=${v}`).join(' · '));

  bucketReport('برد بر حسب اطمینان', signalRows, (r) =>
    r.confidence >= 80 ? '≥80' : r.confidence >= 75 ? '75-79' : r.confidence >= 70 ? '70-74' : r.confidence >= 62 ? '62-69' : '<62',
    ['<62', '62-69', '70-74', '75-79', '≥80']
  );
  bucketReport('برد بر حسب لایه‌های هم‌سو', signalRows, (r) => String(r.alignedLayers), ['2', '3', '4', '5']);
  bucketReport('برد بر حسب لبهٔ امتیاز', signalRows, (r) =>
    r.scoreDiff >= 40 ? '≥40' : r.scoreDiff >= 25 ? '25-39' : r.scoreDiff >= 16 ? '16-24' : '<16',
    ['<16', '16-24', '25-39', '≥40']
  );
  bucketReport('برد بر حسب سشن', signalRows, (r) => (r.sessionOptimal ? 'optimal' : 'off-peak'), ['optimal', 'off-peak']);
  bucketReport('برد بر حسب جهت', signalRows, (r) => r.direction, ['CALL', 'PUT']);
}

main().catch((e) => {
  console.error('PROBE FAILED:', e);
  process.exit(1);
});
