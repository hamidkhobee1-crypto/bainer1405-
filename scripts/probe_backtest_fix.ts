/**
 * probe_backtest_fix.ts — local pre-deploy validation of the v4.0.1 patch:
 * runWalkForwardBacktest with 1000-candle fixtures (previously impossible with 220).
 * Mirrors the POST /api/backtest handler parameters exactly.
 */
import * as fs from 'node:fs';
import { runWalkForwardBacktest } from '../src/engine/walkforward';
import type { Candle } from '../src/types/trading';

function loadCandles(path: string): Candle[] {
  const raw = JSON.parse(fs.readFileSync(path, 'utf-8'));
  const arr: any[] = Array.isArray(raw) ? raw : raw.candles;
  return arr.map((c: any) => ({
    time: Number(c.time ?? c.t),
    open: Number(c.open ?? c.o),
    high: Number(c.high ?? c.h),
    low: Number(c.low ?? c.l),
    close: Number(c.close ?? c.c),
    volume: Number(c.volume ?? c.v ?? 0),
  }));
}

function brief(name: string, r: ReturnType<typeof runWalkForwardBacktest>) {
  if (!r) {
    console.log(`${name}: null (honest — insufficient trades)`);
    return;
  }
  console.log(
    `${name}: evaluated=${r.evaluated} waits=${r.waits} wins=${r.wins} losses=${r.losses} ties=${r.ties}` +
      ` hitRate=${r.hitRatePct}% CI=[${r.ciLowPct},${r.ciHighPct}] avgConf=${r.avgConfidence}` +
      ` calGap=${r.calibrationGapPct} coverage=${r.coveragePct}%`
  );
}

const asset = { id: 'BTCUSDT', decimals: 5 } as any;

// exact handler params (default body): single-pass, lookback=110, purge=1, embargo=1
brief('BTCUSDT 5m  lookback=110', runWalkForwardBacktest(asset, loadCandles('tests/fixtures/replay_BTCUSDT_5m.json'), {
  lookback: 110, mode: 'single-pass', purge: 1, embargo: 1, warmup: 220,
}));
brief('BTCUSDT 15m lookback=110', runWalkForwardBacktest(asset, loadCandles('tests/fixtures/replay_BTCUSDT_15m.json'), {
  lookback: 110, mode: 'single-pass', purge: 1, embargo: 1, warmup: 220,
}));
brief('ETHUSDT 5m  lookback=110', runWalkForwardBacktest({ id: 'ETHUSDT', decimals: 5 } as any, loadCandles('tests/fixtures/replay_ETHUSDT_5m.json'), {
  lookback: 110, mode: 'single-pass', purge: 1, embargo: 1, warmup: 220,
}));
// rolling mode sanity (windowCount default 4)
brief('BTCUSDT 5m  rolling w=4', runWalkForwardBacktest(asset, loadCandles('tests/fixtures/replay_BTCUSDT_5m.json'), {
  lookback: 110, mode: 'rolling', purge: 1, embargo: 1, warmup: 220,
}));
console.log('PROBE-DONE');
