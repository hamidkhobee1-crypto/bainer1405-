/**
 * Replay «مسیر تولیدی 3.0.1» — موتور + زنجیرهٔ کامل گیت‌های gatekeeper (همان مسیر App).
 * این مبنای منصفانهٔ مقایسهٔ apples-to-apples با 4.0.0 است؛ چون نسخهٔ قبلی replay
 * فقط runQuantEngine را می‌سنجید و گیت‌های تولیدی (چاپینس/سایه/ATR/ستاپ شلوغ/...) را نداشت.
 * اجرا: npx tsx scripts/replay_v3_production.ts
 * خروجی: docs/baseline-v3.0.1-production-replay.json
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runDecision } from '../src/engine/gatekeeper';
import type { AssetConfig, Candle } from '../src/types/trading';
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
  { symbol: 'EURUSDT', tf: '5m' },
];

const v3ProdEngine = (asset: AssetConfig, candles: Candle[]) => {
  try {
    const out = runDecision(asset, {
      candles5m: candles,
      source: 'binance_vision',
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
    const r = runReplay(v3ProdEngine, s.symbol, s.tf, '3.0.1-production');
    results.push(r);
    console.log(`${r.symbol} ${r.tf}: سیگنال ${r.signals}/${r.evaluatedCandles} · برد ${r.winRatePct ?? '-'}٪ [${r.wilsonLowPct}..${r.wilsonHighPct}] · اطمینان ${r.avgConfidence}٪ · شکاف ${r.calibrationGapPct}`);
  }
  const aggWins = results.reduce((a, r) => a + r.wins, 0);
  const aggLosses = results.reduce((a, r) => a + r.losses, 0);
  const aggTies = results.reduce((a, r) => a + r.ties, 0);
  const aggSignals = results.reduce((a, r) => a + r.signals, 0);
  const aggEvaluated = results.reduce((a, r) => a + r.evaluatedCandles, 0);
  const summary = {
    engine: '3.0.1-production (engine + full gate chain)',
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
  writeFileSync(join(outDir, 'baseline-v3.0.1-production-replay.json'), JSON.stringify(summary, null, 2));
  console.log(`\nمجموع (تولیدی 3.0.1): سیگنال ${aggSignals}/${aggEvaluated} · برد ${(aggWins / (aggWins + aggLosses) * 100).toFixed(1)}٪`);
}

main().catch((e) => { console.error(e); process.exit(1); });
