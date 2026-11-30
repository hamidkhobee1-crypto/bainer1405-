/**
 * خط مبنای عملکرد نسخهٔ 3.0.1 — موتور دست‌نخورده روی فیکسچر واقعی Binance.
 * اجرا: npx tsx scripts/replay_v3_baseline.ts
 * خروجی: docs/baseline-v3.0.1-replay.json
 *
 * این اسکریپت باید «قبل از هر تغییری در موتور» اجرا شود؛ نتیجهٔ ذخیره‌شده مبنای
 * مقایسهٔ صادقانهٔ 4.0.0 است.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runQuantEngine } from '../src/engine/quantEngine';
import type { Candle } from '../src/types/trading';
import { runReplay } from './replay_lib';

const here = dirname(fileURLToPath(import.meta.url));

const SERIES: Array<{ symbol: string; tf: string }> = [
  { symbol: 'BTCUSDT', tf: '5m' },
  { symbol: 'ETHUSDT', tf: '5m' },
  { symbol: 'SOLUSDT', tf: '5m' },
  { symbol: 'DOGEUSDT', tf: '5m' },
  { symbol: 'XRPUSDT', tf: '5m' },
  { symbol: 'BTCUSDT', tf: '15m' },
  { symbol: 'ETHUSDT', tf: '15m' },
  { symbol: 'EURUSDT', tf: '5m' }, // شاهد مبنا: در 4.0.0 سیگنال رسمی EURUSD از این منبع ممنوع است
];

const v3Engine = (asset: Parameters<typeof runQuantEngine>[0], candles: Candle[]) => {
  try {
    return runQuantEngine(asset, candles, 'binance_vision', false);
  } catch {
    return null;
  }
};

async function main() {
  const results = [];
  for (const s of SERIES) {
    const r = runReplay(v3Engine, s.symbol, s.tf, '3.0.1');
    results.push(r);
    console.log(
      `${r.symbol} ${r.tf}: سیگنال ${r.signals}/${r.evaluatedCandles} · برد ${r.winRatePct ?? '-'}٪ ` +
      `[${r.wilsonLowPct}..${r.wilsonHighPct}] · اطمینان میانگین ${r.avgConfidence}٪ · شکاف ${r.calibrationGapPct} · ECE ${r.ece10Pct}% · Brier ${r.brier}`
    );
  }
  const settled = results.filter((r) => r.signals > 0);
  const aggWins = results.reduce((a, r) => a + r.wins, 0);
  const aggLosses = results.reduce((a, r) => a + r.losses, 0);
  const aggTies = results.reduce((a, r) => a + r.ties, 0);
  const aggSignals = results.reduce((a, r) => a + r.signals, 0);
  const aggEvaluated = results.reduce((a, r) => a + r.evaluatedCandles, 0);
  const summary = {
    engine: '3.0.1',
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
  writeFileSync(join(outDir, 'baseline-v3.0.1-replay.json'), JSON.stringify(summary, null, 2));
  console.log(`\nمجموع 3.0.1: سیگنال ${aggSignals}/${aggEvaluated} · برد ${(aggWins / (aggWins + aggLosses) * 100).toFixed(1)}٪ · ${settled.length} سری فعال`);
}

main().catch((e) => { console.error(e); process.exit(1); });
