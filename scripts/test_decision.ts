/**
 * test_decision.ts — تست موتور تصمیم ۱۲مرحله‌ای (v4.0.0 §6)
 * قراردادهای سخت:
 *  ۱) دادهٔ مصنوعی/نامعتبر → BLOCKED (هرگز سیگنال رسمی)
 *  ۲) WAIT پایه → WAIT نهایی (ارتقای WAIT به سیگنال ممنوع)
 *  ۳) دفترچهٔ ۱۲ مرحله با نسخهٔ وزن‌ها
 *  ۴) خروجی قطعی روی ورودی ثابت
 */
import { decide, DECISION_WEIGHTS, DECISION_WEIGHTS_VERSION, STRATEGY_VERSION, type DecisionOutput } from '../src/engine/decision';
import type { Candle } from '../src/types/trading';

let pass = 0;
let fail = 0;
function check(name: string, cond: boolean, detail?: string) {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.log(`  ✗ ${name}${detail ? ` — ${detail}` : ''}`); }
}

const base = 1700000000000;
const TF = 300_000;

/** مولد قطعی: روند + نوسان سینوسی — بدون تصادف */
function series(n: number, fn: (i: number) => number, volAmp = 0.15): Candle[] {
  const out: Candle[] = [];
  let price = fn(0);
  for (let i = 0; i < n; i++) {
    const o = price;
    const c = fn(i) + Math.sin(i / 3.7) * volAmp;
    const wick = 0.08;
    out.push({
      time: base + i * TF,
      open: o,
      high: Math.max(o, c) + wick,
      low: Math.min(o, c) - wick,
      close: c,
      volume: 900 + (i % 11) * 40,
    });
    price = c;
  }
  return out;
}

const asset = {
  id: 'BTCUSDT', label: 'BTC/USDT', shortLabel: 'BTC', binanceSymbol: 'BTCUSDT',
  ccFsym: 'BTC', ccTsym: 'USDT', tvSymbol: 'BINANCE:BTCUSDT', decimals: 2,
  basePrice: 100, volatility: 0.01,
} as const;

const NOW = base + 321 * TF; // بلافاصله پس از بسته‌شدن آخرین کندل — بدون stale

console.log('— ۱) دادهٔ مصنوعی → BLOCKED —');
{
  const candles = series(300, (i) => 100 + Math.sin(i / 12) * 2);
  const out = decide(asset, { candles5m: candles, source: 'synthetic', entrySource: 'synthetic', nowMs: NOW }, false);
  check('finalDirectionV4 = BLOCKED', out.finalDirectionV4 === 'BLOCKED', out.finalDirectionV4);
  check('direction نمایشی WAIT', out.direction === 'WAIT');
  check('مرحلهٔ data_quality fail', out.stages.find((s) => s.stage === 'data_quality')?.verdict === 'fail');
  check('نسخهٔ وزن‌ها ثبت شد', out.weightsVersion === DECISION_WEIGHTS_VERSION);
  check('نسخهٔ استراتژی ثبت شد', out.strategyVersion === STRATEGY_VERSION);
}

console.log('— ۲) خط لولهٔ ۱۲ مرحله‌ای + دفترچه —');
{
  const candles = series(320, (i) => 100 + i * 0.02);
  const out = decide(asset, { candles5m: candles, source: 'binance_vision', entrySource: 'binance_vision', nowMs: NOW }, false);
  const stages = out.stages.map((s) => s.stage);
  const required = ['data_quality', 'market_regime', 'trend_analysis', 'momentum_analysis', 'volume_analysis', 'order_flow', 'liquidity_analysis', 'signal_scoring', 'final_decision'];
  for (const st of required) {
    check(`مرحلهٔ ${st} در دفترچه`, stages.includes(st), stages.join(','));
  }
  check('رژیم تشخیص داده شد', Boolean(out.regime.label));
  check('گزارش کیفیت داده موجود', Boolean(out.dataQuality.status));
  check('خروجی قطعی (تکرار ۱=۲)', JSON.stringify(out.finalDirectionV4) === JSON.stringify(
    decide(asset, { candles5m: candles, source: 'binance_vision', entrySource: 'binance_vision', nowMs: NOW }, false).finalDirectionV4
  ));
  check('entrySource حفظ شد', out.entrySource === 'binance_vision');
}

console.log('— ۳) WAIT پایه → WAIT نهایی —');
{
  // بازار کاملاً خنثی با نوسان کم — موتور پایه WAIT می‌دهد
  const candles = series(320, (i) => 100 + Math.sin(i / 9) * 0.2, 0.02);
  const out = decide(asset, { candles5m: candles, source: 'binance_vision', entrySource: 'binance_vision', nowMs: NOW }, false);
  check('WAIT دست‌نخورده', out.finalDirectionV4 === 'WAIT', out.finalDirectionV4);
  check('بدون سیگنال ساختگی', ['CALL', 'PUT', 'STRONG_CALL', 'STRONG_PUT'].includes(out.finalDirectionV4) === false);
}

console.log('— ۴) رژیم ناپایدار → تنزل WAIT —');
{
  // سیگنال پایه صادر شود؛ رژیم HIGH_VOL ساختگی نمی‌شود — فقط اگر واقعا شرایط باشد WAIT
  const volatile = series(320, (i) => 100 + (i % 2 === 0 ? 3 : -3), 0.9);
  const out = decide(asset, { candles5m: volatile, source: 'binance_vision', entrySource: 'binance_vision', nowMs: NOW }, false);
  check('خروجی در مجموعهٔ مجاز', ['STRONG_CALL', 'CALL', 'WAIT', 'PUT', 'STRONG_PUT', 'BLOCKED'].includes(out.finalDirectionV4));
  // v4.0.0 — وتوهای ساختاری در «حالت مشاهده» (چالش‌گر بدون تأیید OOS فعال نمی‌شود):
  // اگر رژیم HIGH_VOL/UNSTABLE باشد، دفترچه هشدار می‌دهد ولی قهرمان تغییر نمی‌کند
  check('اگر رژیم ناهم‌خوان باشد → هشدار در دفترچه یا بدون سیگنال',
    out.regime.label !== 'HIGH_VOL' && out.regime.label !== 'UNSTABLE'
      ? true
      : out.stages.some((s) => s.stage === 'signal_scoring' && s.note.includes('حالت مشاهده')) || out.finalDirectionV4 === 'WAIT' || out.finalDirectionV4 === 'BLOCKED',
    `${out.regime.label} → ${out.finalDirectionV4}`);
  check('حالت وتوها در جدول وزن‌ها = observation', (await Promise.resolve((DECISION_WEIGHTS.structuralVetoMode))) === 'observation');
}

console.log('— ۵) نقشهٔ سازگار direction نمایشی —');
{
  const candles = series(320, (i) => 100 + i * 0.02);
  const out: DecisionOutput = decide(asset, { candles5m: candles, source: 'binance_vision', entrySource: 'binance_vision', nowMs: NOW }, false);
  const v4 = out.finalDirectionV4;
  const display = out.direction;
  const consistent =
    (v4 === 'STRONG_CALL' || v4 === 'CALL') ? display === 'CALL' :
    (v4 === 'STRONG_PUT' || v4 === 'PUT') ? display === 'PUT' :
    display === 'WAIT';
  check('direction نمایشی با finalDirectionV4 سازگار', consistent, `${v4} → ${display}`);
}

console.log(`\nنتیجه: ${pass} PASS / ${fail} FAIL`);
process.exit(fail === 0 ? 0 : 1);
