/**
 * test_settlement_fx.ts — سیاست تسویه FX + ممیزی تغییر وضعیت (v4.0.0 §8، §15)
 * قاعدهٔ مأموریت: دادهٔ Binance هرگز مرجع رسمی تسویهٔ EURUSD نیست.
 */
import {
  settlementPolicyFor, isSettlementSourceAllowed, settlementBlockNoteFa,
  settlementChangeAudit, judgeSignal, settleQualityForSource,
} from '../src/engine/settlement';

let pass = 0;
let fail = 0;
function check(name: string, cond: boolean, detail?: string) {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.log(`  ✗ ${name}${detail ? ` — ${detail}` : ''}`); }
}

console.log('— ۱) سیاست منبع تسویه —');
check('EURUSD → fx_required', settlementPolicyFor('EURUSD') === 'fx_required');
check('BTCUSDT → crypto_exchange', settlementPolicyFor('BTCUSDT') === 'crypto_exchange');
check('EURUSD + binance_vision → ممنوع', !isSettlementSourceAllowed('EURUSD', 'binance_vision'));
check('EURUSD + binance → ممنوع', !isSettlementSourceAllowed('EURUSD', 'binance'));
check('EURUSD + okx → ممنوع', !isSettlementSourceAllowed('EURUSD', 'okx'));
check('EURUSD + fx_provider → مجاز', isSettlementSourceAllowed('EURUSD', 'fx_provider'));
check('EURUSD + yahoo_fx → مجاز', isSettlementSourceAllowed('EURUSD', 'yahoo_fx'));
check('BTCUSDT + binance_vision → مجاز', isSettlementSourceAllowed('BTCUSDT', 'binance_vision'));
check('synthetic برای همه ممنوع', !isSettlementSourceAllowed('BTCUSDT', 'synthetic') && !isSettlementSourceAllowed('EURUSD', 'synthetic'));
check('منبع نامشخص → ممنوع', !isSettlementSourceAllowed('BTCUSDT', undefined));

console.log('— ۲) برچسب کیفیت —');
check('EURUSD+fx_provider → exact', settleQualityForSource('EURUSD', 'fx_provider') === 'exact');
check('EURUSD+binance_vision → approximate (رکورد قدیمی)', settleQualityForSource('EURUSD', 'binance_vision') === 'approximate');
check('BTCUSDT+binance_vision → exact', settleQualityForSource('BTCUSDT', 'binance_vision') === 'exact');
check('BTCUSDT+okx → approximate', settleQualityForSource('BTCUSDT', 'okx') === 'approximate');
check('یادداشت فارسی EURUSD', settlementBlockNoteFa('EURUSD') !== null);
check('یادداشت فارسی BTCUSDT → null', settlementBlockNoteFa('BTCUSDT') === null);

console.log('— ۳) داوری (مساوی = TIE، رُند نمایش‌سازگار) —');
check('CALL بالا → WIN', judgeSignal('CALL', 100, 100.01, 2).status === 'WIN');
check('CALL مساوی → TIE', judgeSignal('CALL', 100, 100, 2).status === 'TIE');
check('PUT پایین → WIN', judgeSignal('PUT', 100, 99.99, 2).status === 'WIN');
check('رُند 2 اعشار: 6.797/6.805 → 6.80/6.80؟ نه — این مورد باید TIE شود', judgeSignal('CALL', 6.797, 6.805, 2).status === 'TIE');

console.log('— ۴) ممیزی تغییر وضعیت (append-only) —');
{
  const rec = { id: 'S1', status: 'WIN' as const };
  const audit = settlementChangeAudit(rec, 'LOSS', 'reconcile', 'worker');
  check('تغییر تسویه‌شده → رکورد ممیزی', audit !== null && audit.from === 'WIN' && audit.to === 'LOSS');
  const same = settlementChangeAudit(rec, 'WIN', 'noop', 'worker');
  check('بدون تغییر → null', same === null);
}

console.log(`\nنتیجه: ${pass} PASS / ${fail} FAIL`);
process.exit(fail === 0 ? 0 : 1);
