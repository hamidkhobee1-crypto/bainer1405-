/**
 * test_regime.ts — تست تشخیص رژیم بازار + ساختار/نقدینگی (v4.0.0 §4.2، §4.5)
 * سری‌های قطعی: روند صعودی، روند نزولی، رنج، شکست، نوسان بالا.
 */
import { detectRegime, REGIME_LABEL_FA, regimeAllowsStrategy } from '../src/engine/regime';
import { pivotSwings, detectStructure } from '../src/engine/structure';
import type { Candle } from '../src/types/trading';

let pass = 0;
let fail = 0;
function check(name: string, cond: boolean, detail?: string) {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.log(`  ✗ ${name}${detail ? ` — ${detail}` : ''}`); }
}

const TF = 300_000;
const base = 1700000000000;

function mkSeries(fn: (i: number) => number, n: number, amp = 0.2): Candle[] {
  const out: Candle[] = [];
  let price = fn(0);
  for (let i = 0; i < n; i++) {
    const target = fn(i);
    const o = price;
    const c = target;
    const wick = Math.max(amp * c * 0.002, Math.abs(c - o) * 0.2);
    out.push({ time: base + i * TF, open: o, high: Math.max(o, c) + wick, low: Math.min(o, c) - wick, close: c, volume: 1000 + (i % 5) * 50 });
    price = c;
  }
  return out;
}

console.log('— ۱) روند صعودی قوی —');
{
  const up = mkSeries((i) => 100 * Math.pow(1.0012, i), 300);
  const r = detectRegime(up);
  check('برچسب روند صعودی', r.label === 'STRONG_BULL' || r.label === 'WEAK_BULL' || r.label === 'BREAKOUT', r.label);
  check('استراتژی روند مجاز', regimeAllowsStrategy(r, 'trend'));
  check('ADX بالا', (r.metrics.adx ?? 0) > 20, String(r.metrics.adx));
  check('تراز صعودی', r.metrics.alignment === 'bull');
  check('یادداشت فارسی', REGIME_LABEL_FA[r.label].length > 3);
}

console.log('— ۲) روند نزولی قوی —');
{
  // نزول با نوسان کافی برای شناسایی سوینگ‌ها (دامنهٔ 0.004 > شیب هر کندل)
  const down = mkSeries((i) => 100 * Math.pow(0.9988, i) * (1 + 0.004 * Math.sin(i / 2.3)), 300);
  const r = detectRegime(down);
  check('برچسب روند نزولی', r.label === 'STRONG_BEAR' || r.label === 'WEAK_BEAR' || r.label === 'BREAKOUT', r.label);
  check('تراز نزولی', r.metrics.alignment === 'bear');
  check('ساختار نزولی (LH/LL)', r.structure.trend === 'down' || r.structure.choch !== null, r.structure.trend);
}

console.log('— ۳) بازار رنج —');
{
  const range = mkSeries((i) => 100 + Math.sin(i / 6) * 0.4, 300, 0.05);
  const r = detectRegime(range);
  check('برچسب رنج یا نوسان کم', r.label === 'RANGE' || r.label === 'LOW_VOL' || r.label === 'WEAK_BULL' || r.label === 'WEAK_BEAR', r.label);
  check('استراتژی رنج یا بازگشتی مجاز', regimeAllowsStrategy(r, 'range') || regimeAllowsStrategy(r, 'reversal'));
  check('استراتژی روند در رنج ممنوع نیست به‌دلیل HIGH_VOL', r.label !== 'HIGH_VOL');
}

console.log('— ۴) شکست (Breakout) —');
{
  // ۲۰۰ کندل فشرده + انفجار پایانی
  const candles: Candle[] = [];
  let price = 100;
  for (let i = 0; i < 220; i++) {
    const drift = i < 200 ? Math.sin(i / 9) * 0.06 : 0;
    const boost = i >= 200 ? (i - 199) * 0.55 : 0;
    const o = price;
    const c = 100 + drift + boost;
    const wick = i < 200 ? 0.03 : 0.15;
    candles.push({ time: base + i * TF, open: o, high: Math.max(o, c) + wick, low: Math.min(o, c) - wick, close: c, volume: 1000 + i });
    price = c;
  }
  const r = detectRegime(candles);
  check('برچسب BREAKOUT یا HIGH_VOL یا روند قوی', ['BREAKOUT', 'HIGH_VOL', 'STRONG_BULL'].includes(r.label), r.label);
}

console.log('— ۵) ساختار: پیوت، BOS، FVG، Sweep —');
{
  // روند صعودی با پول‌بک‌های کافی — HH/HL قاطع (شیب 0.12 > دامنهٔ موج 0.8 در هر سیکل)
  const sw = mkSeries((i) => 100 + i * 0.12 + Math.sin(i / 2.5) * 0.8, 60, 0.05);
  const swings = pivotSwings(sw, 2);
  check('پیوت‌ها شناسایی شدند', swings.length >= 4, String(swings.length));
  const st = detectStructure(sw, 2);
  check('روند ساختاری صعودی', st.trend === 'up', st.trend);
  // FVG: کندل سوم با گپ روی دو کندل قبل
  const fvgCandles = mkSeries((i) => (i < 10 ? 100 : i === 10 ? 100 : i === 11 ? 100 : i === 12 ? 102 : 102 + (i - 12) * 0.01), 20, 0.02);
  const st2 = detectStructure(fvgCandles, 2);
  check('خروجی ساختار فیلدهای الزامی دارد', st2.note.length > 5 && Array.isArray(st2.fvg));
}

console.log('— ۶) پایداری: دادهٔ ثابت خروجی قطعی —');
{
  const s = mkSeries((i) => 100 + (i % 5) * 0.01, 260);
  const a = detectRegime(s);
  const b = detectRegime(s);
  check('خروجی تکرارپذیر (قطعی)', JSON.stringify(a.label) === JSON.stringify(b.label) && a.confidence === b.confidence);
}

console.log(`\nنتیجه: ${pass} PASS / ${fail} FAIL`);
process.exit(fail === 0 ? 0 : 1);
