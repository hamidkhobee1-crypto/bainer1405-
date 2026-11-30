/**
 * test_net_performance.ts + test_monte_carlo.ts (v4.0.0 §10، §11)
 * سربه‌سیر، هزینه‌ها، m Unit经济 + قطعیت‌سنجی مونت‌کارلو.
 */
import { breakEvenWinRate, breakEvenWinRateWithCosts, computeNetPerformance, settlePnl, totalCostPct } from '../src/engine/netPerformance';
import { runMonteCarlo, payoutSensitivityGrid } from '../src/engine/monteCarlo';
import type { SignalRecord } from '../src/types/trading';

let pass = 0;
let fail = 0;
function check(name: string, cond: boolean, detail?: string) {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.log(`  ✗ ${name}${detail ? ` — ${detail}` : ''}`); }
}
const close = (a: number, b: number, eps = 1e-9) => Math.abs(a - b) <= eps;

console.log('— ۱) سربه‌سیر مدل پرداخت ثابت (§11) —');
check('breakEven(0.9) = 52.63٪', close(breakEvenWinRate({ payoutRatio: 0.9, tieRefundRatio: 0 }) * 100, 52.63157894736842, 1e-6));
check('breakEven(1.0) = 50٪', close(breakEvenWinRate({ payoutRatio: 1, tieRefundRatio: 0 }) * 100, 50));
check('هزینه → سربه‌سیر بالاتر', breakEvenWinRateWithCosts({ payoutRatio: 0.9, tieRefundRatio: 0 }, { feePct: 0.1, spreadPct: 0.05, slippagePct: 0.05 }) > breakEvenWinRate({ payoutRatio: 0.9, tieRefundRatio: 0 }));
check('totalCost جمع می‌شود', close(totalCostPct({ feePct: 0.1, spreadPct: 0.02, slippagePct: 0.03 }), 0.15));

console.log('— ۲) PnL واحدها —');
{
  const win = settlePnl('WIN', { payoutRatio: 0.9, tieRefundRatio: 0 });
  const loss = settlePnl('LOSS', { payoutRatio: 0.9, tieRefundRatio: 0 });
  const tie = settlePnl('TIE', { payoutRatio: 0.9, tieRefundRatio: 0 });
  check('برد = +0.9', close(win.grossPnlUnits, 0.9));
  check('باخت = −1', close(loss.grossPnlUnits, -1));
  check('TIE با بازپرداخت صفر = 0', close(tie.pnlUnits, 0));
  const c = settlePnl('WIN', { payoutRatio: 0.9, tieRefundRatio: 0 }, { spreadPct: 2 });
  check('هزینه از برد کسر شد', c.pnlUnits < 0.9);
}

console.log('— ۳) computeNetPerformance روی نمونهٔ شناخته‌شده —');
{
  const mk = (status: SignalRecord['status']): SignalRecord => ({
    id: status, issuedAt: 0, candleOpenTime: 0, candleCloseTime: 0, assetId: 'BTCUSDT', assetLabel: 'BTC',
    direction: 'CALL', confidence: 80, entryPrice: 1, status, reasons: [], decimals: 2,
  });
  // 60 برد، 40 باخت → برد 60٪ → سود خالص = 60*0.9 − 40 = 14 → انتظار 0.14
  const recs = [...Array(60).fill(0).map(() => mk('WIN')), ...Array(40).fill(0).map(() => mk('LOSS')), mk('TIE'), mk('PENDING')];
  const rep = computeNetPerformance(recs, { payoutRatio: 0.9, tieRefundRatio: 0 });
  check('نرخ برد = 60٪', rep.winRatePct === 60, String(rep.winRatePct));
  check('TIE شمرده شد اما از WR کنار ماند', rep.ties === 1 && rep.trades === 101, `ties=${rep.ties} trades=${rep.trades}`);
  check('سود خالص = +14', close(rep.netProfitUnits, 14, 1e-6), String(rep.netProfitUnits));
  check('انتظار خالص = 14/101', Math.abs(rep.netExpectancyUnits - 14 / 101) < 1e-3);
  check('profitable=true (60 > سربه‌سیر)', rep.profitable === true);
  check('MaxDD = 40 (باخت‌های بعد از قلهٔ برد)', rep.maxDrawdownUnits === 40, String(rep.maxDrawdownUnits));
}

console.log('— ۴) مونت‌کارلو: قطعیت و بازه‌ها —');
{
  const outcomes = [...Array(55).fill('WIN'), ...Array(45).fill('LOSS')] as Array<'WIN' | 'LOSS'>;
  const a = runMonteCarlo(outcomes, { iterations: 500, seed: 42 })!;
  const b = runMonteCarlo(outcomes, { iterations: 500, seed: 42 })!;
  check('خروجی قطعی (seed ثابت)', JSON.stringify(a.drawdown) === JSON.stringify(b.drawdown) && a.expectedNetUnits === b.expectedNetUnits);
  check('نرخ برد منبع = 55٪', a.sourceWinRatePct === 55);
  check('p95 ≥ p50 ≥ p90 ≥ ... ترتیب صدکها', a.drawdown.p95 >= a.drawdown.p90 && a.drawdown.p90 >= a.drawdown.p50);
  check('احتمال‌ها در [0,1]', Object.values(a.probLossStreakAtLeast).every((p) => p >= 0 && p <= 1));
  check('نمونهٔ مسیر ≤ ۲۰', a.sampleEquityPaths.length <= 20);
  const lossOnly = [...Array(50).fill('LOSS')] as Array<'WIN' | 'LOSS'>;
  const mcL = runMonteCarlo(lossOnly, { iterations: 200, seed: 1 })!;
  check('همه باخت → DD p50 = 50', mcL.drawdown.p50 === 50, String(mcL.drawdown.p50));
  const winOnly = [...Array(50).fill('WIN')] as Array<'WIN' | 'LOSS'>;
  const mcW = runMonteCarlo(winOnly, { iterations: 200, seed: 1 })!;
  check('همه برد → DD = 0', mcW.drawdown.p50 === 0);
  check('همه برد → احتمال باخت متوالی = 0', mcW.probLossStreakAtLeast[3] === 0);
}

console.log('— ۵) نمونهٔ کم → null صادقانه —');
check('کمتر از ۱۰ نتیجه → null', runMonteCarlo(['WIN', 'LOSS', 'WIN'] as Array<'WIN' | 'LOSS'>) === null);

console.log('— ۶) جدول حساسیت payout —');
{
  const grid = payoutSensitivityGrid(55);
  const p90 = grid.find((g) => g.payout === 0.9)!;
  check('انتظار 55٪ با payout 0.9 مثبت', p90.expectancyUnits > 0, String(p90.expectancyUnits));
  const grid45 = payoutSensitivityGrid(50);
  check('برد 50٪ با payout 0.9 → انتظار منفی', grid45.find((g) => g.payout === 0.9)!.expectancyUnits < 0);
  check('سربه‌سیر در جدول درست', Math.abs(p90.breakEvenWinRatePct - 52.6) < 0.1);
}

console.log(`\nنتیجه: ${pass} PASS / ${fail} FAIL`);
process.exit(fail === 0 ? 0 : 1);
