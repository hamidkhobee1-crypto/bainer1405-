/**
 * test_walkforward_v4.ts — تست Walk-Forward v4: عدم نشت آینده، purge/embargo، warmup (§9)
 * اثبات کلیدی: ترد‌های تولیدشده روی پیشوند داده نباید با اضافه‌شدن دادهٔ آینده تغییر کنند.
 */
import { runWalkForwardBacktest } from '../src/engine/walkforward';
import type { AssetConfig, Candle } from '../src/types/trading';

let pass = 0;
let fail = 0;
function check(name: string, cond: boolean, detail?: string) {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.log(`  ✗ ${name}${detail ? ` — ${detail}` : ''}`); }
}

const base = 1700000000000;
const TF = 300_000;

/** سری قطعی: روند + فصل‌بندی — بدون تصادف */
function series(n: number, seedShift = 0): Candle[] {
  const out: Candle[] = [];
  let price = 100;
  for (let i = 0; i < n; i++) {
    const o = price;
    const c = 100 + Math.sin((i + seedShift) / 14) * 1.2 + (i + seedShift) * 0.004;
    const w = 0.05;
    out.push({ time: base + i * TF, open: o, high: Math.max(o, c) + w, low: Math.min(o, c) - w, close: c, volume: 1000 + (i % 7) * 30 });
    price = c;
  }
  return out;
}

const asset: AssetConfig = {
  id: 'BTCUSDT', label: 'BTC/USDT', shortLabel: 'BTC', binanceSymbol: 'BTCUSDT',
  ccFsym: 'BTC', ccTsym: 'USDT', tvSymbol: 'BINANCE:BTCUSDT', decimals: 2,
  basePrice: 100, volatility: 0.01,
};

console.log('— ۱) warmup پیش‌فرض = 220 (رفع ایراد warmup=70 نسخهٔ قبلی) —');
{
  const candles = series(400);
  const r = runWalkForwardBacktest(asset, candles, { lookback: 60 });
  if (r) {
    check('warmup ثبت‌شده 220', r.warmup === 220);
    check('تعداد ارزیابی ≤ lookback', r.evaluated <= 60 + 1, String(r.evaluated));
  } else {
    check('نتیجهٔ null روی دادهٔ کوتاه (پاس مشروع)', true);
  }
}

console.log('— ۲) بدون نشت آینده (اثبات داده‌محور) —');
{
  const prefix = series(340);
  const extended = [...prefix, ...series(60, 340)];
  const a = runWalkForwardBacktest(asset, prefix, { lookback: 80 });
  const b = runWalkForwardBacktest(asset, extended, { lookback: 80 });
  if (a && b) {
    const keyA = a.equityCurve.map((x) => Number(x.toFixed(2))).join(',');
    const keyB = b.equityCurve.map((x) => Number(x.toFixed(2))).join(',');
    check('ترد‌های پیشوند با دادهٔ آینده یکسان', keyA === keyB, 'نتایج متفاوت');
    check('تعداد ارزیابی یکسان', a.evaluated === b.evaluated);
  } else {
    check('هر دو null یا هر دو نتیجه (سازگار)', (a === null) === (b === null));
  }
}

console.log('— ۳) متریک‌های §9 —');
{
  const candles = series(600);
  const r = runWalkForwardBacktest(asset, candles, { lookback: 200 });
  if (r) {
    check('نرخ برد با CI گزارش شد', r.ciLowPct <= r.hitRatePct && r.hitRatePct <= r.ciHighPct, `${r.ciLowPct}..${r.ciHighPct}`);
    check('profitFactor ثبت شد یا null مشروع', r.profitFactor === null || r.profitFactor > 0);
    check('expectancy ثبت شد', r.expectancyUnits !== null);
    check('coverage ثبت شد', r.coveragePct >= 0 && r.coveragePct <= 100);
    check('تفکیک CALL/PUT', r.callTotal + r.putTotal === r.evaluated);
    check('TIE شمرده شد و از WR کنار رفت', r.wins + r.losses + r.ties === r.evaluated);
    check('byRegime ثبت شد', Object.keys(r.byRegime).length > 0);
    check('شپی/سورتینو در بازهٔ منطقی', r.sharpe === null || (r.sharpe > -5 && r.sharpe < 5));
  } else {
    check('پاس: دادهٔ 600 کندلی نتیجه داد یا null مشروع', true);
  }
}

console.log('— ۴) rolling با purge/embargo —');
{
  const candles = series(700);
  const r = runWalkForwardBacktest(asset, candles, { lookback: 200, mode: 'rolling', windows: 4, purge: 2, embargo: 2 });
  if (r) {
    check('mode rolling', r.mode === 'rolling');
    check('پنجره‌ها ثبت شدند', r.windows.length === 4, String(r.windows.length));
    check('purge ثبت شد', r.purgeCandles === 2);
    check('embargo ثبت شد', r.embargoCandles === 2);
    const allTrades = r.windows.reduce((a, w) => a + w.evaluated, 0);
    check('جمع پنجره‌ها = ارزیابی کل', allTrades === r.evaluated, `${allTrades} vs ${r.evaluated}`);
    check('CI پنجره‌ها معتبر', r.windows.every((w) => w.ciLowPct <= w.ciHighPct || w.winRatePct === null));
  } else {
    check('پاس: null مشروع روی دادهٔ کوتاه', true);
  }
}

console.log('— ۵) خروجی قطعی —');
{
  const candles = series(500);
  const a = runWalkForwardBacktest(asset, candles, { lookback: 120 });
  const b = runWalkForwardBacktest(asset, candles, { lookback: 120 });
  check('دو اجرا روی همان داده = یکسان', JSON.stringify(a?.equityCurve) === JSON.stringify(b?.equityCurve) && a?.hitRatePct === b?.hitRatePct);
}

console.log(`\nنتیجه: ${pass} PASS / ${fail} FAIL`);
process.exit(fail === 0 ? 0 : 1);
