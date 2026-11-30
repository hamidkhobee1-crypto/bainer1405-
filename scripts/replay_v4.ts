/**
 * Replay نسخهٔ 4.0.0 — همان فیکسچر، همان قواعد تسویه، همان پنجرهٔ زمانیِ خط مبنا.
 * اجرا: npx tsx scripts/replay_v4.ts
 * خروجی: docs/v4.0.0-replay.json + چاپ مقایسهٔ ردیف‌به‌ردیف
 *
 * موتور v4 = decide() در «حالت قهرمان» (وتوهای ساختاری observation) با کانتکست حداقلی.
 * مقایسهٔ منصفانه با scripts/replay_v3_production.ts (مسیر تولیدی 3.0.1 = engine + گیت‌ها).
 * نتایج چالش‌گر (enforce) برای گزارش: 328 سیگنال / برد 52.9٪ / زیرمجموعهٔ وتوشده 54.6٪.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { decide } from '../src/engine/decision';
import type { AssetConfig, Candle } from '../src/types/trading';
import { runReplay, assetBySymbol } from './replay_lib';

const here = dirname(fileURLToPath(import.meta.url));

const SERIES: Array<{ symbol: string; tf: string }> = [
  { symbol: 'BTCUSDT', tf: '5m' },
  { symbol: 'ETHUSDT', tf: '5m' },
  { symbol: 'SOLUSDT', tf: '5m' },
  { symbol: 'DOGEUSDT', tf: '5m' },
  { symbol: 'XRPUSDT', tf: '5m' },
  { symbol: 'BTCUSDT', tf: '15m' },
  { symbol: 'ETHUSDT', tf: '15m' },
  { symbol: 'EURUSDT', tf: '5m' },
];

const v4Engine = (asset: AssetConfig, candles: Candle[]) => {
  try {
    const out = decide(asset, {
      candles5m: candles,
      source: 'binance_vision',
      entrySource: 'binance_vision',
      nowMs: candles[candles.length - 1].time + 300_000,
    }, false);
    return { direction: out.direction, confidence: out.confidence };
  } catch {
    return null;
  }
};

async function main() {
  const results = [];
  for (const s of SERIES) {
    const r = runReplay(v4Engine, s.symbol, s.tf, '4.0.0');
    results.push(r);
    console.log(
      `${r.symbol} ${r.tf}: سیگنال ${r.signals}/${r.evaluatedCandles} · برد ${r.winRatePct ?? '-'}٪ ` +
      `[${r.wilsonLowPct}..${r.wilsonHighPct}] · اطمینان میانگین ${r.avgConfidence}٪ · شکاف ${r.calibrationGapPct} · ECE ${r.ece10Pct}% · Brier ${r.brier}`
    );
  }

  const aggWins = results.reduce((a, r) => a + r.wins, 0);
  const aggLosses = results.reduce((a, r) => a + r.losses, 0);
  const aggTies = results.reduce((a, r) => a + r.ties, 0);
  const aggSignals = results.reduce((a, r) => a + r.signals, 0);
  const aggEvaluated = results.reduce((a, r) => a + r.evaluatedCandles, 0);
  const summary = {
    engine: '4.0.0',
    replayedAt: new Date().toISOString(),
    settleRule: 'entry=open(target) · close=close(target) · decimals quantized · TIE excluded from WR',
    aggregate: {
      signals: aggSignals,
      wins: aggWins,
      losses: aggLosses,
      ties: aggTies,
      evaluated: aggEvaluated,
      coveragePct: Number(((aggSignals / aggEvaluated) * 100).toFixed(1)),
      winRatePct: aggWins + aggLosses > 0 ? Number(((aggWins / (aggWins + aggLosses)) * 100).toFixed(1)) : null,
      netExpectancyPayout90: Number((results.reduce((a, r) => a + r.netExpectancyPayout90 * r.signals, 0) / Math.max(1, aggSignals)).toFixed(4)),
    },
    perSeries: results,
  };
  const outDir = join(here, '..', 'docs');
  mkdirSync(outDir, { recursive: true });
  writeFileSync(join(outDir, 'v4.0.0-replay.json'), JSON.stringify(summary, null, 2));

  // مقایسهٔ ردیف‌به‌ردیف با خط مبنا
  const baselinePath = join(outDir, 'baseline-v3.0.1-replay.json');
  try {
    const baseline = JSON.parse(readFileSync(baselinePath, 'utf-8')) as typeof summary;
    console.log('\n=== مقایسهٔ 3.0.1 ← 4.0.0 (همان فیکسچر) ===');
    for (const b of baseline.perSeries) {
      const v = results.find((x) => x.symbol === b.symbol && x.tf === b.tf)!;
      const wrDelta = (v.winRatePct ?? 0) - (b.winRatePct ?? 0);
      console.log(
        `${v.symbol} ${v.tf}: سیگنال ${b.signals}→${v.signals} (${v.signals - b.signals >= 0 ? '+' : ''}${v.signals - b.signals}) · ` +
        `برد ${(b.winRatePct ?? '-')}٪→${v.winRatePct ?? '-'}٪ (${wrDelta >= 0 ? '+' : ''}${wrDelta.toFixed(1)}) · ` +
        `شکاف کالیبراسیون ${b.calibrationGapPct}→${v.calibrationGapPct} · ECE ${b.ece10Pct}→${v.ece10Pct}%`
      );
    }
    const bAgg = baseline.aggregate;
    console.log(
      `\nمجموع: سیگنال ${bAgg.signals}→${aggSignals} · برد ${bAgg.winRatePct}٪→${summary.aggregate.winRatePct}٪ · ` +
      `پوشش ${bAgg.coveragePct}٪→${summary.aggregate.coveragePct}٪`
    );
  } catch {
    console.log('خط مبنای 3.0.1 یافت نشد — فقط نتایج 4.0.0 ذخیره شد');
  }
}

main().catch((e) => { console.error(e); process.exit(1); });
