/**
 * تست جامعیت دارایی‌های v2.4.0 — اجرا: npx tsx scripts/test_assets.ts
 * ادعا: ۲۰ ارز دیجیتال جدید (درخواست «تعداد ارزها را ۲۰ دیگر اضافه کن از رمز ارزها»)
 * همهٔ جفت‌های جدید باید: یکتا باشند، فیلدهای کامل داشته باشند، و به‌صورت تک‌تک
 * از کل خط لولهٔ موتور (۱۳ گیت) بدون خطا عبور کنند.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ASSETS, ASSET_MAP } from '../src/constants/assets';
import { runDecision } from '../src/engine/gatekeeper';
import { generateSyntheticCandles } from '../src/services/marketData';

let pass = 0;
let fail = 0;
function check(name: string, actual: unknown, expected: unknown) {
  const ok = Object.is(actual, expected);
  if (ok) { pass++; console.log(`PASS  ${name} → ${String(actual)}`); }
  else { fail++; console.error(`FAIL  ${name} → got ${String(actual)}, expected ${String(expected)}`); }
}

const NEW_20 = [
  'ATOMUSDT', 'ETCUSDT', 'FILUSDT', 'XLMUSDT', 'HBARUSDT',
  'ICPUSDT', 'ARBUSDT', 'OPUSDT', 'INJUSDT', 'SEIUSDT',
  'AAVEUSDT', 'SHIBUSDT', 'PEPEUSDT', 'WIFUSDT', 'BONKUSDT',
  'GALAUSDT', 'SANDUSDT', 'MANAUSDT', 'XTZUSDT', 'VETUSDT',
] as const;

// ---- ۱) تعداد و یکتایی ----
check('تعداد کل دارایی‌ها = ۴۰ (۳۸ کریپتو + طلا + یورو/دلار)', ASSETS.length, 40);
const ids = ASSETS.map((a) => a.id);
check('شناسه‌ها یکتا هستند', new Set(ids).size === ids.length, true);
check('هر دارایی در ASSET_MAP موجود است', ASSETS.every((a) => ASSET_MAP[a.id] === a), true);

// ---- ۲) جامعیت فیلدها برای همهٔ دارایی‌ها ----
const requiredOk = ASSETS.every(
  (a) =>
    typeof a.label === 'string' && a.label.length > 0 &&
    typeof a.shortLabel === 'string' && a.shortLabel.length > 0 &&
    typeof a.binanceSymbol === 'string' && a.binanceSymbol.length > 0 &&
    typeof a.ccFsym === 'string' && a.ccFsym.length > 0 &&
    typeof a.ccTsym === 'string' && a.ccTsym.length > 0 &&
    typeof a.tvSymbol === 'string' && a.tvSymbol.includes(':') &&
    Number.isInteger(a.decimals) && a.decimals >= 0 &&
    a.basePrice > 0 &&
    a.volatility > 0 && a.volatility < 0.02
);
check('فیلدهای الزامی همهٔ ۴۰ دارایی کامل و معتبر', requiredOk, true);

// ---- ۳) بیست ارز جدید ----
const missing = NEW_20.filter((id) => !ASSET_MAP[id]);
check('هر ۲۰ ارز جدید در فهرست حاضرند', missing.length, 0);
check('تعداد ارزهای کریپتو = ۳۸ (بدون طلا PAXG)', ASSETS.filter((a) => a.id.endsWith('USDT') && a.id !== 'PAXGUSDT').length, 38);

const labelOk = NEW_20.every((id) => {
  const a = ASSET_MAP[id];
  return a.label === `${id.replace('USDT', '')}/USDT`;
});
check('label جفت‌های جدید با قالب <BASE>/USDT سازگار', labelOk, true);

const tvOk = NEW_20.every((id) => ASSET_MAP[id].tvSymbol === `BINANCE:${id}`);
check('tvSymbol جفت‌های جدید = BINANCE:<ID>', tvOk, true);

const workerText = readFileSync(join(process.cwd(), 'deploy', 'worker.ts'), 'utf8');
const workerMissing = NEW_20.filter((id) => !workerText.includes(`${id}: '${id}'`));
check('proxy سرور (BINANCE_SYMBOLS) هر ۲۰ نماد جدید را مسیریابی می‌کند', workerMissing.length, 0);

// ---- ۴) اسموک موتور: هر ارز جدید تک‌تک از ۱۳ گیت عبور می‌کند ----
// کندل‌های ساختگی قطعی با همان سازوکار فال‌بک واقعی برنامه (شکل واقعی بازار)
const directions = new Set(['CALL', 'PUT', 'WAIT']);
let smokeOk = 0;
let smokeFailIdx = 0;
NEW_20.forEach((id, i) => {
  const asset = ASSET_MAP[id];
  try {
    const candles = generateSyntheticCandles(asset, 220);
    const outcome = runDecision(asset, { candles5m: candles, nowMs: 1_700_000_000_000 + 86_400_000 }, true);
    const valid =
      directions.has(outcome.finalDirection) &&
      Array.isArray(outcome.gateBlocks) &&
      Array.isArray(outcome.gateNotes) &&
      outcome.entryZone.low > 0 &&
      outcome.entryZone.low <= outcome.entryZone.high &&
      typeof outcome.overlapScore === 'number';
    if (valid) smokeOk++;
    else smokeFailIdx = i + 1;
  } catch (err) {
    console.error(`FAIL  smoke ${id} → استثنا: ${String(err)}`);
    smokeFailIdx = i + 1;
  }
});
check('اسموک موتور ۱۳ گیت روی ۲۰ ارز جدید (بدون استثنا، خروجی معتبر)', `${smokeOk}/20`, '20/20');
check('هیچ شاخص اسموک ناموفق', smokeFailIdx, 0);

// نمونهٔ خروجی برای شواهد
const sample = ASSET_MAP['PEPEUSDT'];
const sampleOut = runDecision(sample, { candles5m: generateSyntheticCandles(sample, 220), nowMs: 1_700_000_000_000 + 86_400_000 }, true);
console.log(`نمونهٔ PEPEUSDT → جهت=${sampleOut.finalDirection} امتیاز=${sampleOut.overlapScore} ناحیهٔ ورود=[${sampleOut.entryZone.low}, ${sampleOut.entryZone.high}] گیت‌های مسدود=${sampleOut.gateBlocks.length}`);

console.log('\n==========================================================');
console.log(`نتیجه: ${pass} PASS / ${fail} FAIL`);
process.exit(fail > 0 ? 1 : 0);
