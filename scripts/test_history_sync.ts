/**
 * test_history_sync.ts — تست‌های پاک‌سازی ماندگار تاریخچه (v2.9.0)
 *
 * اجرا: npx tsx scripts/test_history_sync.ts
 *
 * پوشش:
 *  ۱) cancelPendingPush — صف upsert پس از پاک‌سازی خالی می‌ماند و هیچ fetchی زده نمی‌شود
 *  ۲) queuePushSignals بدون cancel — بعد از debounce یک POST می‌زند
 *  ۳) clearServerSignals — DELETE با توکن مدیریتی X-Admin-Token (fetch شبیه‌سازی‌شده؛ بدون شبکه)
 *  ۴) getHistoryClearedAt — در محیط بدون localStorage → 0 (شکست نرم)
 *  ۵) mergeRecords — ادغام بر اساس id و چربیدن تسویه‌شدهٔ سرور بر PENDING محلی
 */
import assert from 'node:assert';
import {
  cancelPendingPush,
  clearServerSignals,
  getHistoryClearedAt,
  mergeRecords,
  queuePushSignals,
} from '../src/services/historyApi';
import type { SignalRecord } from '../src/types/trading';

let pass = 0;
let fail = 0;
function check(name: string, cond: boolean) {
  if (cond) { pass++; console.log(`PASS  ${name}`); }
  else { fail++; console.log(`FAIL  ${name}`); }
}

function fakeRecord(id: string, status: SignalRecord['status'] = 'WIN'): SignalRecord {
  return {
    id,
    issuedAt: 1796000000000,
    candleOpenTime: 1795999700000,
    candleCloseTime: 1796000000000,
    assetId: 'BTCUSDT',
    assetLabel: 'بیت‌کوین',
    direction: 'CALL',
    confidence: 71,
    entryPrice: 59000,
    closePrice: 59100,
    status,
    reasons: [],
    decimals: 1,
  };
}

async function main() {
  console.log('==== TEST HISTORY SYNC — پاک‌سازی ماندگار v2.9.0 ====');

  // ── ۱) cancelPendingPush در Node امن است و صف را خالی می‌کند ──
  let threw = false;
  try {
    queuePushSignals([fakeRecord('T1')]);
    cancelPendingPush();
  } catch {
    threw = true;
  }
  check('cancelPendingPush بدون استثنا (Node-safe)', !threw);

  // ── ۲) پس از cancel، debounce هیچ fetchی نمی‌زند ──
  let fetchCalls = 0;
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async () => {
    fetchCalls++;
    return new Response(JSON.stringify({ available: true, saved: 0 }), { status: 200 });
  }) as typeof fetch;
  await new Promise((r) => setTimeout(r, 3000)); // بیشتر از PUSH_DEBOUNCE_MS (۲۵۰۰)
  check('پس از cancel هیچ upsertی به سرور نرفت (fetch=0)', fetchCalls === 0);

  // ── ۳) queue بدون cancel → یک POST با شکل درست ──
  queuePushSignals([fakeRecord('T2')]);
  await new Promise((r) => setTimeout(r, 3000));
  check('queue بدون cancel → دقیقاً یک POST', fetchCalls === 1);

  // ── ۴) clearServerSignals — DELETE + هدر مدیریتی (بدون تماس واقعی) ──
  let deleteMethod = '';
  let guardHeader = '';
  globalThis.fetch = (async (_url, init) => {
    const i = (init ?? {}) as RequestInit;
    deleteMethod = String(i.method ?? 'GET');
    guardHeader = String((i.headers as Record<string, string>)?.['X-Admin-Token'] ?? '');
    return new Response(JSON.stringify({ available: true, cleared: 10 }), { status: 200 });
  }) as typeof fetch;
  const ok = await clearServerSignals('test-admin-token');
  check('clearServerSignals → true', ok === true);
  check('متد DELETE', deleteMethod === 'DELETE');
  check('هدر مدیریتی X-Admin-Token', guardHeader === 'test-admin-token');

  // ── ۵) شکست شبکه → false و نشانگر پاک‌سازی ثبت نمی‌شود ──
  globalThis.fetch = (async () => { throw new Error('offline'); }) as typeof fetch;
  const nok = await clearServerSignals('test-admin-token');
  check('clearServerSignals در شکست شبکه → false', nok === false);
  globalThis.fetch = originalFetch;

  // ── ۶) getHistoryClearedAt در Node (بدون localStorage) → 0 ──
  check('getHistoryClearedAt بدون localStorage → 0', getHistoryClearedAt() === 0);

  // ── ۷) mergeRecords — چربیدن تسویه‌شدهٔ سرور بر PENDING محلی ──
  const local = fakeRecord('R1', 'PENDING');
  const server = fakeRecord('R1', 'WIN');
  const merged = mergeRecords([local], [server]);
  check('mergeRecords: تسویه‌شدهٔ سرور چربید', merged.length === 1 && merged[0].status === 'WIN');

  console.log(`\nنتیجه: ${pass} PASS / ${fail} FAIL`);
  if (fail > 0) process.exit(1);
}

main().catch((e) => {
  console.error('TEST HISTORY SYNC FAILED:', e);
  process.exit(1);
});
