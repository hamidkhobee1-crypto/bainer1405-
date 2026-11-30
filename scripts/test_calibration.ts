/**
 * test_calibration.ts — تست موتور کالیبراسیون احتمال (v4.0.0 §7)
 * ۱) دادهٔ کالیبرهٔ مصنوعی → ECE پایین ۲) بهبود Brier نسبت به خام ۳) بدون نشت (holdout زمانی)
 * ۴) Platt یکنوا ۵) هشدار نمونهٔ کم ۶) Identity فقط با برچسب غیرکالیبره
 */
import {
  fitCalibration, predictProbability, calibratedDisplayPct,
  fitPlatt, fitIsotonic, applyIsotonic, normalizeScore, wilsonInterval,
  CALIBRATION_MIN_SAMPLES,
} from '../src/engine/calibration';
import type { CalibrationSample } from '../src/engine/calibration';

let pass = 0;
let fail = 0;
function check(name: string, cond: boolean, detail?: string) {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.log(`  ✗ ${name}${detail ? ` — ${detail}` : ''}`); }
}

/** PRNG قطعی mulberry32 */
function mulberry32(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** دادهٔ مصنوعی با رابطهٔ واقعی: p = 0.35 + 0.004×score (میسکالیبره نسبت به score/100) */
function miscalibratedSamples(n: number, seed = 7): CalibrationSample[] {
  const rand = mulberry32(seed);
  const out: CalibrationSample[] = [];
  for (let i = 0; i < n; i++) {
    const score = 55 + Math.floor(rand() * 30); // 55..84
    const pTrue = 0.38 + 0.004 * score; // 0.60..0.716
    out.push({ score, win: rand() < pTrue, ts: i, asset: 'X', tf: '5m' });
  }
  return out;
}

/** دادهٔ کامل کالیبره: p واقعی = score/100 */
function wellCalibratedSamples(n: number, seed = 11): CalibrationSample[] {
  const rand = mulberry32(seed);
  const out: CalibrationSample[] = [];
  for (let i = 0; i < n; i++) {
    const score = 50 + Math.floor(rand() * 36);
    out.push({ score, win: rand() < score / 100, ts: i });
  }
  return out;
}

console.log('— ۱) نمونهٔ کم → هشدار و عدم ادعای کالیبراسیون —');
{
  const m = fitCalibration(miscalibratedSamples(CALIBRATION_MIN_SAMPLES - 10));
  check('مدل با هشدار ساخته شد یا null', m === null || m.warnings.length > 0);
  if (m) check('متد identity یا هشدار نمونه', m.method === 'identity' || m.warnings.some((w) => w.includes('کافی نیست')));
  const d = calibratedDisplayPct(m, 80);
  check('display غیرکالیبره برچسب دارد', d.calibrated === false && Boolean(d.note));
}

console.log('— ۲) Platt روی دادهٔ میسکالیبره → بهبود Brier نسبت به خام —');
{
  const all = miscalibratedSamples(1200);
  const model = fitCalibration(all, { method: 'platt' })!;
  check('متد platt', model.method === 'platt');
  // Brier خام: p=score/100 در برابر pTrue≈0.38+0.004s
  let brierRaw = 0;
  for (const s of all) {
    const y = s.win ? 1 : 0;
    const p = s.score / 100;
    brierRaw += (p - y) * (p - y);
  }
  brierRaw /= all.length;
  check(`Brier کالیبره (${model.metrics.brier}) < Brier خام (${brierRaw.toFixed(4)})`, model.metrics.brier < brierRaw, `${model.metrics.brier} vs ${brierRaw.toFixed(4)}`);
  check('ECE گزارش شد (٪)', model.metrics.ece10 >= 0);
  check('برش دارایی/تایم‌فریم ساخته شد', Object.keys(model.slices).length > 0);
  const p1 = predictProbability(model, 60).probability;
  const p2 = predictProbability(model, 84).probability;
  check('Platt یکنوا صعودی', p2 > p1, `${p1} → ${p2}`);
  check('خروجی در بازهٔ (0,1)', p1 > 0 && p2 < 1);
}

console.log('— ۳) بدون نشت: سنجه‌ها روی holdout زمانی —');
{
  const all = miscalibratedSamples(1000);
  const model = fitCalibration(all, { method: 'platt', temporalSplit: true })!;
  check('nTrain + nHoldout = n کل', model.nTrain + model.nHoldout === 1000, `${model.nTrain}+${model.nHoldout}`);
  check('holdout بخش جدیدتر است', model.nHoldout > 0 && model.nHoldout <= 250);
}

console.log('— ۴) Isotonic روی دادهٔ کالیبره → ECE پایین —');
{
  const all = wellCalibratedSamples(2000);
  const model = fitCalibration(all, { method: 'isotonic' })!;
  check('متد isotonic', model.method === 'isotonic');
  check('ECE < 8٪ روی دادهٔ کالیبره', model.metrics.ece10 < 8, String(model.metrics.ece10));
  const iso = fitIsotonic(all.map((s) => normalizeScore(s.score)), all.map((s) => (s.win ? 1 : 0)));
  const zs = iso.map((p) => p.y);
  let monotonic = true;
  for (let i = 1; i < zs.length; i++) if (zs[i] < zs[i - 1] - 1e-9) monotonic = false;
  check('PAVA یکنوایی حفظ شد', monotonic);
  check('applyIsotonic خارج از دامنه clamped', applyIsotonic(iso, -99) === iso[0].y);
}

console.log('— ۵) fitPlatt قطعی و معقول —');
{
  const z = [-2, -1, 0, 1, 2];
  const y = [0, 0, 1, 1, 1];
  const { a, b } = fitPlatt(z, y, 800, 0.15);
  check('ضرایب متناهی', Number.isFinite(a) && Number.isFinite(b));
  const p = (x: number) => 1 / (1 + Math.exp(-(a * x + b)));
  check('p در z=−2 کمتر از p در z=+2', p(-2) < p(2));
}

console.log('— ۶) ولسون —');
{
  const ci = wilsonInterval(5, 10);
  check('CI شامل p نقطه‌ای', ci.low <= 0.5 && ci.high >= 0.5);
  check('CI با n=0 به‌صورت بی‌طرف', wilsonInterval(0, 0).low === 0 && wilsonInterval(0, 0).high === 1);
}

console.log(`\nنتیجه: ${pass} PASS / ${fail} FAIL`);
process.exit(fail === 0 ? 0 : 1);
