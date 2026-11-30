/**
 * test_security_worker.ts — تست امنیتی Worker (v4.0.0 §16)
 * داوری ضد دست‌کاری، allowlist مبدأ، rate limit، ساخت Env خالی.
 */
import {
  judgeWireConsistency, originAllowed, rateLimit,
} from '../deploy/worker';
import type { SignalWire } from '../deploy/worker';

let pass = 0;
let fail = 0;
function check(name: string, cond: boolean, detail?: string) {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.log(`  ✗ ${name}${detail ? ` — ${detail}` : ''}`); }
}

const wire = (o: Partial<SignalWire>): SignalWire => ({
  id: 'TEST-1', issued_at: 1700000000000, candle_open_time: 1700000000000,
  candle_close_time: 1700000300000, asset_id: 'BTCUSDT', asset_label: 'BTC/USDT',
  direction: 'CALL', confidence: 80, entry_price: 100, entry_quote: null,
  close_price: null, status: 'PENDING', settle_source: null, settle_quality: null,
  decimals: 2, tf: '5m', reasons: null,
  ...o,
});

console.log('— ۱) گارد ضد دست‌کاری (§16) —');
check('PENDING → همیشه سازگار', judgeWireConsistency(wire({})).ok);
check('WIN سازگار (100 → 101 CALL)', judgeWireConsistency(wire({ status: 'WIN', close_price: 101 })).ok);
check('LOSS سازگار (100 → 99 CALL)', judgeWireConsistency(wire({ status: 'LOSS', close_price: 99 })).ok);
check('TIE سازگار (100 → 100)', judgeWireConsistency(wire({ status: 'TIE', close_price: 100 })).ok);
{
  const r = judgeWireConsistency(wire({ status: 'WIN', close_price: 99 }));
  check('ادعای WIN غلط رد شد', !r.ok, r.reason);
}
{
  const r = judgeWireConsistency(wire({ status: 'LOSS', close_price: 101 }));
  check('ادعای LOSS غلط رد شد', !r.ok);
}
{
  const r = judgeWireConsistency(wire({ status: 'WIN', close_price: 100.534, decimals: 2 }));
  check('عدد نارُند نمایش‌سازگار رد شد (100.534 با 2 اعشار)', !r.ok, r.reason);
}

console.log('— ۲) Allowlist مبدأ —');
{
  const same = new Request('https://bainri-apshn-koi-2.hamid-khobee1.workers.dev/api/signals', { headers: { origin: 'https://bainri-apshn-koi-2.hamid-khobee1.workers.dev' } });
  check('مبدأ خودِ worker مجاز', originAllowed(same));
  const canonical = new Request('https://bainri-apshn-koi-2.hamid-khobee1.workers.dev/api/signals', { headers: { origin: 'https://bainri-apshn-koi-2.hamid-khobee1.workers.dev' } });
  check('مبدأ کانونی مجاز', originAllowed(canonical));
  const evil = new Request('https://bainri-apshn-koi-2.hamid-khobee1.workers.dev/api/signals', { headers: { origin: 'https://evil.example.com' } });
  check('مبدأ خارجی رد شد', !originAllowed(evil));
  const noOrigin = new Request('https://bainri-apshn-koi-2.hamid-khobee1.workers.dev/api/signals');
  check('بدون Origin (کلاینت غیرمرورگری) → مجاز با rate limit', originAllowed(noOrigin));
}

console.log('— ۳) Rate Limit (توکن‌باکت پنجرهٔ ۶۰ث) —');
{
  const ip = '198.51.100.7';
  const mk = () => new Request('https://x/api/signals', { headers: { 'cf-connecting-ip': ip } });
  let exceeded = false;
  for (let i = 0; i < 35; i++) {
    if (!rateLimit(mk(), 'test-bucket', 30)) { exceeded = true; break; }
  }
  check('درخواست ۳۱+ مسدود شد', exceeded);
  const other = new Request('https://x/api/signals', { headers: { 'cf-connecting-ip': '198.51.100.8' } });
  check('IP دیگر مجاز', rateLimit(other, 'test-bucket', 30));
}

console.log(`\nنتیجه: ${pass} PASS / ${fail} FAIL`);
process.exit(fail === 0 ? 0 : 1);
