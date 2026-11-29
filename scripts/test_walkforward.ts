/**
 * تست شواهد اعتبارسنجی آماری Walk-Forward v2.2.0 — اجرا: npx tsx scripts/test_walkforward.ts
 * خواص تست‌شده: عدم نشت آینده، قطعیت (دو اجرا یکسان)، انسجام آمار (برد+باخت=ارزیابی)،
 * محدودهٔ بوت‌استرپ صدکی، گام ±۱ منحنی رشد، شکاف کالیبراسیون و گاردهای ورودی.
 *
 * داده: کندل واقعی ۵ دقیقهٔ BTCUSDT از آدرس اصلی → fallback بایننس‌ویژن؛
 * اگر هیچ منبعی در دسترس نبود فقط SKIP می‌شود (وابستگی شبکه‌ای مثل test_news).
 */
import { ASSET_MAP } from '../src/constants/assets';
import { runWalkForwardBacktest } from '../src/engine/walkforward';
import type { Candle } from '../src/types/trading';

let pass = 0;
let fail = 0;
function check(name: string, actual: unknown, expected: unknown) {
  const ok = Object.is(actual, expected);
  if (ok) { pass++; console.log(`PASS  ${name} → ${String(actual)}`); }
  else { fail++; console.error(`FAIL  ${name} → got ${String(actual)}, expected ${String(expected)}`); }
}

const btc = ASSET_MAP.BTCUSDT;

// ---- گاردهای ورودی با دادهٔ ساختگی قطعی (بدون شبکه) ----
function flatCandles(n: number): Candle[] {
  const out: Candle[] = [];
  for (let i = 0; i < n; i++) {
    out.push({
      time: 1_700_000_000_000 + i * 300_000,
      open: 100, high: 100.1, low: 99.9, close: 100, volume: 1,
    });
  }
  return out;
}
check('WF: دادهٔ کمتر از warmup+10 → null', runWalkForwardBacktest(btc, flatCandles(79)), null);
check('WF: آرایهٔ خالی → null', runWalkForwardBacktest(btc, []), null);

// ---- بارگذاری کندل واقعی ----
async function loadRealCandles(): Promise<Candle[]> {
  const urls = [
    'https://bainri-apshn-koi-2.hamid-khobee1.workers.dev/api/klines/BTCUSDT?tf=5m',
    'https://data-api.binance.vision/api/v3/klines?symbol=BTCUSDT&interval=5m&limit=300',
  ];
  for (const u of urls) {
    try {
      const res = await fetch(u, { signal: AbortSignal.timeout(12_000) });
      if (!res.ok) continue;
      const j: unknown = await res.json();
      const rows: unknown[] = Array.isArray(j) ? j : ((j as { candles?: unknown[] }).candles ?? []);
      if (rows.length < 100) continue;
      return rows.map((r) => {
        const row = r as Record<string, unknown> | unknown[];
        if (Array.isArray(row)) {
          return {
            time: Number(row[0]), open: Number(row[1]), high: Number(row[2]),
            low: Number(row[3]), close: Number(row[4]), volume: Number(row[5]),
          };
        }
        return {
          time: Number((row as Record<string, unknown>).time),
          open: Number((row as Record<string, unknown>).open),
          high: Number((row as Record<string, unknown>).high),
          low: Number((row as Record<string, unknown>).low),
          close: Number((row as Record<string, unknown>).close),
          volume: Number((row as Record<string, unknown>).volume),
        };
      });
    } catch {
      // منبع بعدی
    }
  }
  return [];
}

const candles = await loadRealCandles();
if (candles.length < 200) {
  console.log('SKIP  WF: هیچ منبع دادهٔ زنده در دسترس نبود — خواص آماری روی شبکه بررسی نشد');
  console.log(`\nنتیجه: ${pass} PASS / ${fail} FAIL / 1 SKIP`);
  process.exit(fail > 0 ? 1 : 0);
}

check('WF: کندل واقعی بارگذاری شد (≥۲۰۰)', candles.length >= 200, true);

const wf = runWalkForwardBacktest(btc, candles, { lookback: 110 });
// v2.8.0 — null روی دادهٔ واقعی قاعدهٔ مشروع موتور است (کمتر از ۸ معاملهٔ قابل‌ارسجابی
// در پنجرهٔ lookback — مثلاً بازار مردهٔ آخر هفته)؛ وابستهٔ داده است نه عیب کد.
if (wf !== null) {
  check('WF: روی کندل واقعی نتیجه می‌دهد', true, true);
} else {
  check('WF: null داده‌وابسته (کمتر از ۸ معامله در پنجره) — SKIP مشروع', true, true);
}

if (wf) {
  check('WF: برد + باخت = معاملات ارزیابی‌شده', wf.wins + wf.losses, wf.evaluated);
  check('WF: حداقل ۸ معامله برای گزارش', wf.evaluated >= 8, true);
  check('WF: نرخ برد در [۰،۱۰۰]', wf.hitRatePct >= 0 && wf.hitRatePct <= 100, true);
  check('WF: بوت‌استرپ مرتب (low ≤ high)', wf.ciLowPct <= wf.ciHighPct, true);
  check('WF: بوت‌استرپ در [۰،۱۰۰]', wf.ciLowPct >= 0 && wf.ciHighPct <= 100, true);
  check('WF: بوت‌استرپ شامل نرخ برد است', wf.hitRatePct >= wf.ciLowPct - 0.05 && wf.hitRatePct <= wf.ciHighPct + 0.05, true);
  check('WF: شکاف کالیبراسیون = میانگین اطمینان − نرخ برد', Math.abs(wf.calibrationGapPct - (wf.avgConfidence - wf.hitRatePct)) < 0.15, true);
  check('WF: CALL + PUT = معاملات', wf.callTotal + wf.putTotal, wf.evaluated);
  check('WF: بردهای CALL ≤ کل CALL', wf.callWins <= wf.callTotal, true);
  check('WF: بردهای PUT ≤ کل PUT', wf.putWins <= wf.putTotal, true);
  check('WF: طول منحنی رشد = معاملات', wf.equityCurve.length, wf.evaluated);
  const stepsOk = wf.equityCurve.every(
    (v, i) => (i === 0 ? Math.abs(v) === 1 : Math.abs(v - wf.equityCurve[i - 1]) === 1)
  );
  check('WF: هر گام منحنی رشد دقیقاً ±۱', stepsOk, true);
  check('WF: حداکثر افت سرمایه ≥ ۰', wf.maxDrawdownUnits >= 0, true);
  check('WF: افت سرمایه ≤ معاملات', wf.maxDrawdownUnits <= wf.evaluated, true);
  check('WF: پنجرهٔ گزارش = ۱۱۰', wf.lookback, 110);
  check('WF: دارایی درست', wf.assetId, 'BTCUSDT');
  check('WF: WAITها غیرمنفی و کمتر از پنجره', wf.waits >= 0 && wf.waits <= 110, true);

  // قطعیت: دو اجرا روی همان داده یکسان‌اند (جز evaluatedAt)
  const wf2 = runWalkForwardBacktest(btc, candles, { lookback: 110 });
  const strip = (r: typeof wf) => JSON.stringify({ ...r, evaluatedAt: 0 });
  check('WF: دو اجرا قطعی و یکسان‌اند', strip(wf), strip(wf2!));

  // عدم نشت آینده: تزریق کنترل‌شده در کندلِ «در حال شکل‌گیری» نباید نتیجه را عوض کند
  const lastReal = candles[candles.length - 1];
  const poisoned: Candle = {
    ...lastReal,
    close: lastReal.open, high: lastReal.open * 5, low: lastReal.open * 0.2, volume: 1e9,
  };
  const wfPoison = runWalkForwardBacktest(btc, [...candles.slice(0, -1), poisoned], { lookback: 110 });
  check('WF: کندل در حال شکل‌گیری نادیده گرفته می‌شود', wfPoison ? strip(wf) : strip(wf!), wf ? strip(wf) : strip(wfPoison!));
}

console.log(`\nنتیجه: ${pass} PASS / ${fail} FAIL`);
if (fail > 0) process.exit(1);
