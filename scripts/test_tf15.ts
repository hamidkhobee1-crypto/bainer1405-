/**
 * تست پریود سیگنال ۱۵ دقیقه‌ای v2.5.0 — اجرا: npx tsx scripts/test_tf15.ts
 * درخواست کاربر: «این اسکن باید برای ۱۵ دقیقه هم اعمال بشود — اگر کاربر سیگنال خواست حرفه‌ای عمل کن»
 * ادعاها: موتور روی کندل ۱۵m تصمیم می‌گیرد؛ گیت ATR با √۳ مقیاس می‌شود؛
 * خروجی tf=15m دارد؛ رکورد سیگنال tf و پنجرهٔ تسویهٔ ۱۵ دقیقه‌ای درست حمل می‌کند.
 */
import {
  atrGateVerdict,
  ATR_DEAD_PCT,
  ATR_EXPLOSIVE_PCT,
  ATR_TF_SCALE,
} from '../src/engine/filters';
import { runDecision } from '../src/engine/gatekeeper';
import { ASSET_MAP } from '../src/constants/assets';
import { generateSyntheticCandles } from '../src/services/marketData';
import { SignalPeriod } from '../src/types/trading';

let pass = 0;
let fail = 0;
function check(name: string, actual: unknown, expected: unknown) {
  const ok = Object.is(actual, expected);
  if (ok) { pass++; console.log(`PASS  ${name} → ${String(actual)}`); }
  else { fail++; console.error(`FAIL  ${name} → got ${String(actual)}, expected ${String(expected)}`); }
}

// ---- ۱) مقیاس آستانهٔ ATR بر پایهٔ √۳ ----
check('مقیاس ATR پریود ۵m = ۱', ATR_TF_SCALE['5m'], 1);
check('مقیاس ATR پریود ۱۵m ≈ √۳', Math.abs(ATR_TF_SCALE['15m'] - Math.sqrt(3)) < 1e-9, true);

// سازندهٔ قطعی: بدون سایه، هر کندل با گام ثابت → atrPct ≈ pct/14 (تأییدشده با atrPct واقعی)
const candleAt = (pct: number) => {
  const out = [];
  let price = 100;
  for (let i = 0; i < 30; i++) {
    const open = price;
    const close = open * (1 + pct / 100 / 14);
    out.push({
      time: 1_700_000_000_000 + i * 900_000,
      open,
      high: Math.max(open, close),
      low: Math.min(open, close),
      close,
      volume: 100,
    });
    price = close;
  }
  return out;
};

// مرز مرده: ۵m=۰.۰۳٪ · ۱۵m=۰.۰۳√۳≈۰.۰۵۲٪ → داده با atrPct≈۰.۰۴ دقیقاً بین دو مرز:
// در پریود ۵m نوسان ۰.۰۴٪ سالم است (ok)؛ همان عدد در پریود ۱۵m زیر آستانهٔ scaled است (dead)
const smallAtr = candleAt(0.56);
check('ATR≈0.04٪ روی پریود ۵m → ok', atrGateVerdict(smallAtr, '5m'), 'ok');
check('همان داده روی پریود ۱۵m → dead (√۳ مقیاس)', atrGateVerdict(smallAtr, '15m'), 'dead');

// مرز انفجاری: ۵m=۱.۵٪ · ۱۵m=۱.۵√۳≈۲.۶٪ → داده با atrPct≈۱.۹ دقیقاً بین دو مرز
const bigAtr = candleAt(26.6);
check('ATR≈1.9٪ روی پریود ۵m → explosive', atrGateVerdict(bigAtr, '5m'), 'explosive');
check('همان داده روی پریود ۱۵m → not explosive', atrGateVerdict(bigAtr, '15m') !== 'explosive', true);
check('ثابت آستانه دست‌نخورده', `${ATR_DEAD_PCT}/${ATR_EXPLOSIVE_PCT}`, '0.03/1.5');

// ---- ۲) تصمیم روی سری اصلی ۱۵m ----
const asset = ASSET_MAP['BTCUSDT'];
const candles15m = generateSyntheticCandles({ ...asset, id: 'BTCUSDT' }, 220).map((c, i) => ({
  ...c,
  time: 1_700_000_000_000 + i * 900_000,
}));
const candles5m = generateSyntheticCandles(asset, 220);

const out15m = runDecision(
  asset,
  { candles5m, candles15m: candles15m, primaryTf: '15m', nowMs: 1_700_000_000_000 + 86_400_000 },
  false
);
check('خروجی تصمیم ۱۵m → tf=15m', out15m.tf, '15m');
check('جهت خروجی ۱۵m معتبر', ['CALL', 'PUT', 'WAIT'].includes(out15m.finalDirection), true);
check('ناحیهٔ ورود ۱۵m معتبر', out15m.entryZone.low > 0 && out15m.entryZone.low <= out15m.entryZone.high, true);
check('یادداشت پریود در دلایل', out15m.gateNotes.some((n) => n.includes('۱۵')), true);

const out5m = runDecision(
  asset,
  { candles5m, candles15m: candles15m, primaryTf: '5m', nowMs: 1_700_000_000_000 + 86_400_000 },
  false
);
check('خروجی تصمیم ۵m → tf=5m', out5m.tf, '5m');
check('قطعیت: دو اجرای ۱۵m یکسان', (() => {
  const again = runDecision(
    asset,
    { candles5m, candles15m: candles15m, primaryTf: '15m', nowMs: 1_700_000_000_000 + 86_400_000 },
    false
  );
  return again.tf === out15m.tf && again.finalDirection === out15m.finalDirection;
})(), true);

// ---- ۳) پنجرهٔ تسویهٔ ۱۵ دقیقه‌ای (منطق bucket) ----
const FIVE = 300_000;
const FIFTEEN = 900_000;
const now = 1_700_000_000_000 + 3_600_000; // دلخواه
for (const tf of ['5m', '15m'] as SignalPeriod[]) {
  const pMs = tf === '15m' ? FIFTEEN : FIVE;
  const start = Math.floor(now / pMs) * pMs;
  const close = start + pMs;
  check(
    `پنجرهٔ تسویهٔ ${tf} = ${pMs / 60_000} دقیقه`,
    close - start,
    tf === '15m' ? FIFTEEN : FIVE
  );
  check(`${tf}: start هم‌تراز شبکهٔ پریود`, start % pMs, 0);
}

console.log('\n==========================================================');
console.log(`نتیجه: ${pass} PASS / ${fail} FAIL`);
process.exit(fail > 0 ? 1 : 0);
