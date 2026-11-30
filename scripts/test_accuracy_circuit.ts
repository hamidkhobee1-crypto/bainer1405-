/**
 * test_accuracy_circuit.ts — تست واحد مدار دقت (v2.15.0)
 * اجرا: npx tsx scripts/test_accuracy_circuit.ts
 */
import {
  applyAccuracyCircuit,
  buildAccuracyContext,
  type AccuracyContext,
} from '../src/engine/accuracy';
import type { SignalRecord } from '../src/types/trading';

let pass = 0;
let fail = 0;
function check(name: string, cond: boolean, detail?: string) {
  if (cond) {
    pass++;
    console.log(`  ✓ ${name}`);
  } else {
    fail++;
    console.log(`  ✗ ${name}${detail ? ` — ${detail}` : ''}`);
  }
}

const wfContext = (o: Partial<AccuracyContext>): AccuracyContext => ({
  wfEvaluated: 0,
  wfHitRatePct: 0,
  wfCiHighPct: 0,
  wfAvgConfidencePct: 0,
  liveSettled: 0,
  liveWinRatePct: 0,
  liveScope: 'none',
  ...o,
});

function rec(id: string, assetId: SignalRecord['assetId'], status: SignalRecord['status'], closeTime: number): SignalRecord {
  return {
    id,
    issuedAt: closeTime - 300_000,
    candleOpenTime: closeTime - 300_000,
    candleCloseTime: closeTime,
    assetId,
    assetLabel: assetId,
    direction: 'CALL',
    confidence: 80,
    entryPrice: 1,
    status,
    reasons: [],
    decimals: 4,
  };
}

console.log('— ۱) بدون داده (fail-open) —');
{
  const v = applyAccuracyCircuit(86, null, 70);
  check('اطمینان دست‌نخورده', v.calibratedConfidence === 86);
  check('بدون بلوک', !v.blockReason);
  check('بدون جریمه', v.thresholdSurcharge === 0);
}

console.log('— ۲) شکاف بزرگ کالیبراسیون (مورد زندهٔ امروز: اعلام ۸۸ / واقعی ۳۳) —');
{
  // شبیه‌سازی: اطمینان خام پس از بونوس ۸۸، WF: اعلامی میانگین ۸۴، برد واقعی ۵۴ → شکاف ۳۰
  const acc = wfContext({
    wfEvaluated: 40,
    wfHitRatePct: 54,
    wfCiHighPct: 68,
    wfAvgConfidencePct: 84,
  });
  const v = applyAccuracyCircuit(88, acc, 70);
  check('کالیبره: نصف شکاف کم شد (۸۸ → ۷۳)', v.calibratedConfidence === 73, `got ${v.calibratedConfidence}`);
  check('جریمهٔ آستانه = ۱۰ (سقف)', v.thresholdSurcharge === 10);
  check('بلوک: ۷۳ به آستانهٔ ۸۰ نرسید', !!v.blockReason, v.blockReason);
}

console.log('— ۳) شکاف کم — هیچ مداخله‌ای —');
{
  const acc = wfContext({
    wfEvaluated: 40,
    wfHitRatePct: 78,
    wfCiHighPct: 88,
    wfAvgConfidencePct: 82,
  });
  const v = applyAccuracyCircuit(80, acc, 70);
  check('کالیبره = ۷۸ (شکاف ۴×۰٫۵)', v.calibratedConfidence === 78, `got ${v.calibratedConfidence}`);
  check('بدون جریمه', v.thresholdSurcharge === 0);
  check('بدون بلوک', !v.blockReason);
  check('یادداشت شفافیت دارد', v.notes.some((n) => n.includes('کالیبراسیون دقت')));
}

console.log('— ۴) ترمز سخت Walk-Forward (بردِ اثبات‌شده زیر سکه‌انداز) —');
{
  const acc = wfContext({
    wfEvaluated: 30,
    wfHitRatePct: 48,
    wfCiHighPct: 52,
    wfAvgConfidencePct: 80,
  });
  const v = applyAccuracyCircuit(85, acc, 70);
  check('بلوک ترمز WF', !!v.blockReason && v.blockReason.includes('ترمز دقت Walk-Forward'));
}

console.log('— ۵) ترمز سخت زنده (۳۳٪ برد در ۱۲ سیگنال — دقیقاً وضع امروز) —');
{
  const acc = wfContext({ liveSettled: 12, liveWinRatePct: 33.3, liveScope: 'portfolio' });
  const v = applyAccuracyCircuit(86, acc, 70);
  check('بلوک ترمز زنده', !!v.blockReason && v.blockReason.includes('ترمز دقت زنده'));
  check('عدد اعلامی هم کالیبره نشان داده می‌شود', v.calibratedConfidence === 86);
}

console.log('— ۶) دقت زندهٔ سالم — بدون بلوک —');
{
  const acc = wfContext({ liveSettled: 12, liveWinRatePct: 58.3, liveScope: 'portfolio' });
  const v = applyAccuracyCircuit(80, acc, 70);
  check('بدون بلوک', !v.blockReason);
}

console.log('— ۷) buildAccuracyContext: اولویت دارایی، حذف TIE/PENDING، پنجرهٔ ۱۲تایی —');
{
  const now = Date.now();
  const sigs: SignalRecord[] = [
    rec('a1', 'BTCUSDT', 'WIN', now - 1000),
    rec('a2', 'BTCUSDT', 'LOSS', now - 2000),
    rec('a3', 'BTCUSDT', 'TIE', now - 3000), // باید حذف شود
    rec('a4', 'BTCUSDT', 'PENDING', now - 4000), // باید حذف شود
    rec('p1', 'ETHUSDT', 'WIN', now - 500),
    rec('p2', 'ETHUSDT', 'LOSS', now - 1500),
  ];
  for (let i = 0; i < 10; i++) {
    sigs.push(rec(`h${i}`, 'SOLUSDT', i % 3 === 0 ? 'LOSS' : 'WIN', now - 10_000 - i * 1000));
  }
  const perAsset = buildAccuracyContext(null, sigs, 'SOLUSDT');
  check('دارایی با ۱۰+ نمونه → دامنهٔ asset', perAsset?.liveScope === 'asset');
  check('برد SOL = ۶۰٪ (۶ برد از ۱۰)', perAsset?.liveWinRatePct === 60, `got ${perAsset?.liveWinRatePct}`);

  const portfolio = buildAccuracyContext(null, sigs, 'BTCUSDT');
  check('دارایی با نمونهٔ کم → پنجرهٔ ۱۲تایی portfolio', portfolio?.liveScope === 'portfolio');
  check('پنجرهٔ ۱۲تایی (۱۰ SOL + ETH p1 + BTC a1)', portfolio?.liveSettled === 12, `got ${portfolio?.liveSettled}`);

  const noData = buildAccuracyContext(null, [rec('x', 'BTCUSDT', 'WIN', now)], 'BTCUSDT');
  check('بدون دادهٔ معنادار → null (fail-open)', noData === null);
}

console.log(`\nنتیجه: ${pass} پاس / ${fail} شکست`);
if (fail > 0) process.exit(1);
