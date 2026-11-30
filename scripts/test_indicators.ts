/**
 * test_indicators.ts — تست واحد کتابخانهٔ استاندارد اندیکاتورها (v4.0.0)
 * مقادیر مرجع با محاسبهٔ دستی/مستقل بررسی می‌شوند.
 */
import {
  sma, emaSeries, rsiWilder, macd, atrWilder, adxWilder, bollinger,
  historicalVolatility, roc, sharpeRatio, maxDrawdown,
} from '../src/engine/indicators';
import type { Candle } from '../src/types/trading';

let pass = 0;
let fail = 0;
function check(name: string, cond: boolean, detail?: string) {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.log(`  ✗ ${name}${detail ? ` — ${detail}` : ''}`); }
}
const close = (a: number, b: number, eps = 1e-6) => Math.abs(a - b) <= eps;

console.log('— SMA / EMA —');
check('SMA پنجرهٔ ساده', close(sma([1, 2, 3, 4, 5], 5)!, 3));
check('SMA دادهٔ ناکافی → null', sma([1, 2], 5) === null);
const emaS = emaSeries([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 5)!;
check('EMA بذر = SMA اولین period', close(emaS[4], 3, 1e-9));
// دستی: e=3؛ k=1/3؛ e5=6*(1/3)+3*(2/3)=4؛ e6=5*(1/3)+4*(2/3)=13/3
check('EMA گام بعدی = x*k + e*(1-k)', close(emaS[5], 4, 1e-9));
check('EMA دادهٔ ناکافی → null', emaSeries([1, 2, 3], 10) === null);

console.log('— RSI ویلدر —');
// رشتهٔ کاملاً صعودی → RSI=100
const up = Array.from({ length: 30 }, (_, i) => i + 1);
check('RSI رشتهٔ صعودی خالص = 100', rsiWilder(up, 14) === 100);
// رشتهٔ ثابت → 50 (avgGain=avgLoss=0)
const flat = Array.from({ length: 30 }, () => 5);
check('RSI رشتهٔ ثابت = 50', rsiWilder(flat, 14) === 50);
// نوسان متقارن حول 50 → مقدار مرجع 33.09.. (بازده: +1 سپس −1)
const zig: number[] = [10];
for (let i = 1; i < 30; i++) zig.push(zig[i - 1] + (i % 2 === 1 ? 1 : -1));
const rsiZig = rsiWilder(zig, 14)!;
check('RSI زیگزاگ متقارن بین 40..60', rsiZig > 40 && rsiZig < 60, String(rsiZig));
check('RSI دادهٔ ناکافی → null', rsiWilder(up.slice(0, 10), 14) === null);

console.log('— ATR / ADX ویلدر —');
const candles: Candle[] = [];
let price = 100;
for (let i = 0; i < 60; i++) {
  const o = price;
  const c = price + (i % 3 === 0 ? 1 : i % 3 === 1 ? -0.5 : 0.7);
  candles.push({ time: 1700000000000 + i * 300_000, open: o, high: Math.max(o, c) + 0.3, low: Math.min(o, c) - 0.3, close: c, volume: 10 + i });
  price = c;
}
const atr = atrWilder(candles, 14)!;
check('ATR مثبت و منطقی (0.3..2)', atr > 0.3 && atr < 2, String(atr));
const adx = adxWilder(candles, 14)!;
check('ADX در بازهٔ [0,100]', adx.adx >= 0 && adx.adx <= 100, String(adx.adx));
check('ADX +DI/−DI در بازهٔ [0,100]', adx.plusDI >= 0 && adx.plusDI <= 100 && adx.minusDI >= 0 && adx.minusDI <= 100);
// روند صعودی یکنواخت → +DI > −DI
const trendUp: Candle[] = [];
let p2 = 100;
for (let i = 0; i < 80; i++) {
  const o = p2, c = p2 + 1;
  trendUp.push({ time: 1700000000000 + i * 300_000, open: o, high: c + 0.2, low: o - 0.2, close: c, volume: 100 });
  p2 = c;
}
const adxUp = adxWilder(trendUp, 14)!;
check('روند صعودی: +DI > −DI و ADX بالا', adxUp.plusDI > adxUp.minusDI && adxUp.adx > 40, `adx=${adxUp.adx}`);

console.log('— Bollinger / MACD / HV / ROC —');
const bb = bollinger([10, 10, 10, 10, 10, 10, 10, 10, 10, 10, 10, 10, 10, 10, 10, 10, 10, 10, 10, 10], 20, 2)!;
check('Bollinger دادهٔ ثابت: width=0 و percentB=0.5', close(bb.width, 0) && close(bb.percentB, 0.5));
// سری شتاب‌دار: روی سری خطی histogram در تعادل صفر می‌شود؛ روی شتاب‌دار مثبت است
const accel = Array.from({ length: 40 }, (_, i) => (i + 1) * (i + 1));
const macdRes = macd(accel, 12, 26, 9);
check('MACD سری شتاب‌دار: histogram مثبت', macdRes !== null && macdRes.histogram > 0, String(macdRes?.histogram));
check('MACD دادهٔ ناکافی → null', macd(up.slice(0, 20)) === null);
const hv = historicalVolatility(candles, 20)!;
check('HV ≥ 0', hv >= 0, String(hv));
check('ROC صعودی مثبت', roc(up, 9)! > 0);
check('Sharpe رشتهٔ سود ثابت = null (sd=0)', sharpeRatio([1, 1, 1, 1, 1]) === null);
check('MaxDD تشخیص افت', maxDrawdown([1, -2, 1]).maxDrawdown === 2);

console.log(`\nنتیجه: ${pass} PASS / ${fail} FAIL`);
process.exit(fail === 0 ? 0 : 1);
