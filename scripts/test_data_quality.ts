/**
 * test_data_quality.ts — تست واحد Data Quality Engine (v4.0.0 §8)
 * دادهٔ مصنوعی/گپ/تکراری/کهنه/پرت/OHLC معیوب — همه باید شناسایی شوند.
 */
import { validateCandles, isOfficialDataAllowed, dataQualityNoteFa } from '../src/engine/dataQuality';
import type { Candle } from '../src/types/trading';

let pass = 0;
let fail = 0;
function check(name: string, cond: boolean, detail?: string) {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.log(`  ✗ ${name}${detail ? ` — ${detail}` : ''}`); }
}

const TF = 300_000;
const base = 1700000000000;
function series(n: number, opts: { start?: number; gapAt?: number; dupAt?: number; synthetic?: boolean } = {}): Candle[] {
  const out: Candle[] = [];
  let price = 100;
  for (let i = 0; i < n; i++) {
    let t = (opts.start ?? base) + i * TF;
    if (opts.gapAt !== undefined && i >= opts.gapAt) t += TF * 5;
    if (opts.dupAt !== undefined && i === opts.dupAt) t -= TF;
    const o = price;
    const c = price * (1 + ((i % 7) - 3) * 0.001);
    price = c;
    out.push({
      time: t,
      open: Number(o.toFixed(6)),
      high: Number(Math.max(o, c).toFixed(6)) * 1.001,
      low: Number(Math.min(o, c).toFixed(6)) * 0.999,
      close: Number(c.toFixed(6)),
      volume: 100 + i,
    });
  }
  return out;
}

const NOW = base + 80 * TF;
const good = series(80);

console.log('— ۱) دادهٔ سالم —');
{
  const r = validateCandles(good, { nowMs: NOW, source: 'binance_vision', symbol: 'BTCUSDT', timeframe: '5m' });
  check('وضعیت OK', r.status === 'OK');
  check('امتیاز 100', r.qualityScore === 100);
  check('مجاز برای صدور رسمی', isOfficialDataAllowed(r));
  check('بدون issue', r.issues.length === 0, JSON.stringify(r.issues));
}

console.log('— ۲) دادهٔ مصنوعی (§8: ممنوع در خط رسمی) —');
{
  const r = validateCandles(good, { nowMs: NOW, source: 'synthetic', symbol: 'X', timeframe: '5m' });
  check('وضعیت UNUSABLE', r.status === 'UNUSABLE');
  check('غیرمجاز برای رسمی', !isOfficialDataAllowed(r));
  check('issue synthetic ثبت شد', r.issues.some((i) => i.kind === 'synthetic-feed'));
  const r2 = validateCandles(good, { nowMs: NOW, source: 'synthetic', symbol: 'X', timeframe: '5m', allowSynthetic: true });
  check('با allowSynthetic فقط info است', r2.issues.every((i) => i.severity === 'info') && r2.status === 'OK');
}

console.log('— ۳) شکاف کندل —');
{
  const r = validateCandles(series(80, { gapAt: 40 }), { nowMs: NOW, source: 'binance_vision', symbol: 'B', timeframe: '5m' });
  check('تشخیص شکاف', r.issues.some((i) => i.kind === 'missing-candle-gap'));
  check('وضعیت DEGRADED (هشدار)', r.status === 'DEGRADED');
  check('مجاز رسمی با یادداشت', isOfficialDataAllowed(r));
}

console.log('— ۴) کندل تکراری —');
{
  const r = validateCandles(series(80, { dupAt: 50 }), { nowMs: NOW, source: 'binance_vision', symbol: 'B', timeframe: '5m' });
  check('تشخیص duplicate', r.issues.some((i) => i.kind === 'duplicate-candle'));
  check('وضعیت UNUSABLE', r.status === 'UNUSABLE');
  check('غیرمجاز رسمی', !isOfficialDataAllowed(r));
}

console.log('— ۵) دادهٔ کهنه —');
{
  const r = validateCandles(good, { nowMs: base + 80 * TF + 30 * 60_000, source: 'binance_vision', symbol: 'B', timeframe: '5m' });
  check('تشخیص stale', r.issues.some((i) => i.kind === 'stale-data'));
  check('UNUSABLE', r.status === 'UNUSABLE');
}

console.log('— ۶) OHLC معیوب —');
{
  const broken = good.map((c, i) => (i === 30 ? { ...c, high: Math.min(c.high, c.low) - 1 } : c));
  const r = validateCandles(broken, { nowMs: NOW, source: 'binance_vision', symbol: 'B', timeframe: '5m' });
  check('تشخیص OHLC نامعتبر', r.issues.some((i) => i.kind === 'ohlc-invalid'));
  check('UNUSABLE', r.status === 'UNUSABLE');
}

console.log('— ۷) نمونهٔ پرت —');
{
  const spiked = good.map((c, i) => (i === 60 ? { ...c, close: c.close * 1.5, high: c.high * 1.5 } : c));
  const r = validateCandles(spiked, { nowMs: NOW, source: 'binance_vision', symbol: 'B', timeframe: '5m', zOutlier: 4 });
  check('تشخیص outlier', r.issues.some((i) => i.kind === 'price-outlier'));
  check('DEGRADED نه UNUSABLE', r.status === 'DEGRADED');
}

console.log('— ۸) خالی/ناکافی —');
{
  const r = validateCandles([], { nowMs: NOW, source: 'binance_vision', symbol: 'B', timeframe: '5m' });
  check('آرایهٔ خالی → UNUSABLE', r.status === 'UNUSABLE');
  const r2 = validateCandles(good.slice(0, 20), { nowMs: NOW, source: 'binance_vision', symbol: 'B', timeframe: '5m' });
  check('تاریخچهٔ ناکافی → UNUSABLE', r2.status === 'UNUSABLE');
  check('یادداشت فارسی غیرخالی', dataQualityNoteFa(r2).length > 10);
}

console.log(`\nنتیجه: ${pass} PASS / ${fail} FAIL`);
process.exit(fail === 0 ? 0 : 1);
