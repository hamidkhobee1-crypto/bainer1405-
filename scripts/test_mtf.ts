/**
 * test_mtf.ts — تست موتور تأیید مولتی‌تایم‌فریمی (v4.0.0 §5)
 * ۱) فقط کندل بسته‌شدهٔ هر تایم‌فریم مصرف می‌شود ۲) تعارض ثبت می‌شود
 * ۳) وزن‌گذاری به تفکیک نوع استراتژی ۴) هم‌سویی در بازهٔ [−100,100]
 */
import { mtfConfirm, MTF_TF_MS, MTF_WEIGHTS, closedUntilOf } from '../src/engine/mtf';
import type { Candle } from '../src/types/trading';

let pass = 0;
let fail = 0;
function check(name: string, cond: boolean, detail?: string) {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.log(`  ✗ ${name}${detail ? ` — ${detail}` : ''}`); }
}

const base = 1700000000000;
function mkTf(tfMs: number, n: number, fn: (i: number) => number): Candle[] {
  const out: Candle[] = [];
  let price = fn(0);
  for (let i = 0; i < n; i++) {
    const o = price;
    const c = fn(i);
    out.push({ time: base + i * tfMs, open: o, high: Math.max(o, c) * 1.0005, low: Math.min(o, c) * 0.9995, close: c, volume: 1000 });
    price = c;
  }
  return out;
}

console.log('— ۱) حذف کندل باز —');
{
  // سری 5m با کندل آخرِ باز (بسته‌شدنش در آینده)
  const five = mkTf(MTF_TF_MS['5m'], 100, (i) => 100 + i * 0.1);
  const forming = { ...five[five.length - 1] };
  const closedUntil = forming.time; // کندل آخر هنوز بسته نشده
  const r = mtfConfirm({ '5m': five, '15m': five, '1h': five }, 'CALL', closedUntil, 'trend');
  const v5 = r.verdicts.find((v) => v.tf === '5m')!;
  check('کندل باز در تحلیل مصرف نشد', v5.closedCandles === five.length - 1, `${v5.closedCandles} vs ${five.length - 1}`);
}

console.log('— ۲) هم‌سویی و تعارض —');
{
  const up = mkTf(MTF_TF_MS['15m'], 120, (i) => 100 + i * 0.15);
  const up1h = mkTf(MTF_TF_MS['1h'], 120, (i) => 100 + i * 0.3);
  const r = mtfConfirm({ '15m': up, '1h': up1h }, 'CALL', base + 120 * MTF_TF_MS['15m'], 'trend');
  check('رأی‌های هم‌سو برای کاندید CALL', r.agree >= 1, `${r.agree} agree`);
  check('بدون تعارض سخت', !r.hardConflict);
  check('امتیاز هم‌سویی مثبت', r.alignmentScore > 0, String(r.alignmentScore));
  check('گزارش فارسی تولید شد', r.report.some((x) => x.includes('روند')), r.report.join(' | '));

  const rPut = mtfConfirm({ '15m': up, '1h': up1h }, 'PUT', base + 120 * MTF_TF_MS['15m'], 'trend');
  check('همان داده برای PUT مخالف است', rPut.disagree >= 1, `${rPut.disagree} disagree`);
  check('امتیاز هم‌سویی منفی', rPut.alignmentScore < 0);
}

console.log('— ۳) تعارض سخت در استراتژی روندی —');
{
  // دادهٔ کافی برای هر دو HTF: 15m با ۲۵۰ کندل و 1h با ۲۵۰ کندل؛ closedUntil بر مبنای 15m
  const down = mkTf(MTF_TF_MS['15m'], 250, (i) => 300 - i * 0.2);
  const down1h = mkTf(MTF_TF_MS['1h'], 250, (i) => 300 - i * 0.5);
  const closedUntil = base + 250 * MTF_TF_MS['15m']; // ≥۶۰ کندل بسته‌شدهٔ 1h هم در پنجره است
  const r = mtfConfirm({ '15m': down, '1h': down1h }, 'CALL', closedUntil, 'trend');
  const v15 = r.verdicts.find((v) => v.tf === '15m')!;
  const v1h = r.verdicts.find((v) => v.tf === '1h')!;
  check('هر دو HTF تحلیل شدند', v15.available && v1h.available, `${v15.available}/${v1h.available} · ${v15.closedCandles}/${v1h.closedCandles}`);
  check('تعارض سخت صادر شد', r.hardConflict, JSON.stringify({ a: r.agree, d: r.disagree, t15: v15.trend, t1h: v1h.trend }));
  check('تعارض در گزارش ثبت شد', r.conflicts.length > 0);
}

console.log('— ۴) وزن‌گذاری به تفکیک استراتژی —');
{
  check('وزن 15m در استراتژی روندی بیشتر از بازگشتی', MTF_WEIGHTS['15m'].trend > MTF_WEIGHTS['15m'].reversal);
  check('وزن 1m در استراتژی بازگشتی بیشتر از روندی', MTF_WEIGHTS['1m'].reversal > MTF_WEIGHTS['1m'].trend);
  check('همهٔ وزن‌ها مثبت', Object.values(MTF_WEIGHTS).every((w) => w.trend > 0 && w.reversal > 0 && w.range > 0));
}

console.log('— ۵) دادهٔ نبود = خنثی (fail-open با یادداشت) —');
{
  const r = mtfConfirm({}, 'CALL', Date.now(), 'trend');
  check('بدون داده → همهٔ رأی‌ها خنثی', r.verdicts.every((v) => v.vote === 'neutral'));
  check('بدون تعارض سخت', !r.hardConflict);
  check('امتیاز صفر', r.alignmentScore === 0);
}

console.log('— ۶) همگام‌سازی closedUntil —');
{
  const five = mkTf(MTF_TF_MS['5m'], 10, (i) => 100);
  check('closedUntilOf = باز + پریود', closedUntilOf(five, '5m') === five[five.length - 1].time + MTF_TF_MS['5m']);
}

console.log(`\nنتیجه: ${pass} PASS / ${fail} FAIL`);
process.exit(fail === 0 ? 0 : 1);
