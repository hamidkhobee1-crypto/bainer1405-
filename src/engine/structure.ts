/**
 * Structure & Liquidity Intelligence (v4.0.0) — §4.5 مأموریت.
 *
 * نقش این ماژول فقط «تأیید یا رد ورود» است، نه تولید پیش‌بینی قطعی.
 * همهٔ خروجی‌ها از روی کندل‌های واقعی و با قواعد قطعی ساخته می‌شوند — بدون دادهٔ ساختگی.
 */

import type { Candle } from '../types/trading';
import { atrSimple } from './indicators';

export type StructureTrend = 'up' | 'down' | 'range';

export interface SwingPoint { index: number; time: number; price: number; kind: 'high' | 'low' }

export interface FvgZone { index: number; top: number; bottom: number; kind: 'bullish' | 'bearish'; filled: boolean }

export interface StructureEvent {
  kind: 'HH' | 'HL' | 'LH' | 'LL' | 'BOS' | 'CHOCH' | 'SWEEP' | 'EQUAL_HIGHS' | 'EQUAL_LOWS';
  time: number;
  price: number;
  note: string;
}

export interface StructureResult {
  trend: StructureTrend;
  swings: SwingPoint[];
  lastEvents: StructureEvent[];
  bos: 'bull' | 'bear' | null;
  choch: 'bull' | 'bear' | null;
  sweeps: Array<{ kind: 'bull' | 'bear'; price: number; time: number }>;
  fvg: FvgZone[];
  equalHighs: number[];
  equalLows: number[];
  /** نزدیک‌ترین محدودهٔ حمایت/مقاومت با تعداد برخورد */
  nearestResistance: { price: number; touches: number } | null;
  nearestSupport: { price: number; touches: number } | null;
  note: string;
}

/**
 * سوینگ‌های فراکتالی با پنجرهٔ k در هر طرف (پیش‌فرض ۲).
 * فقط کندل‌های تأییدشده (بودن k کندل پس از پیوت) پیوت حساب می‌شوند — بدون نگاه به آینده.
 */
export function pivotSwings(candles: Candle[], k = 2): SwingPoint[] {
  const out: SwingPoint[] = [];
  for (let i = k; i < candles.length - k; i++) {
    const c = candles[i];
    let isHigh = true, isLow = true;
    for (let j = i - k; j <= i + k; j++) {
      if (j === i) continue;
      if (candles[j].high >= c.high) isHigh = false;
      if (candles[j].low <= c.low) isLow = false;
    }
    if (isHigh) out.push({ index: i, time: c.time, price: c.high, kind: 'high' });
    else if (isLow) out.push({ index: i, time: c.time, price: c.low, kind: 'low' });
  }
  return out;
}

export function detectStructure(candles: Candle[], k = 2): StructureResult {
  const swings = pivotSwings(candles, k);
  const highs = swings.filter((s) => s.kind === 'high');
  const lows = swings.filter((s) => s.kind === 'low');
  const events: StructureEvent[] = [];

  // ساختار: HH/HL یا LH/LL از دو سوینگ آخر هر نوع
  const h1 = highs[highs.length - 1];
  const h2 = highs[highs.length - 2];
  const l1 = lows[lows.length - 1];
  const l2 = lows[lows.length - 2];

  let hh: boolean | null = null, hl: boolean | null = null, lh: boolean | null = null, ll: boolean | null = null;
  if (h1 && h2) {
    hh = h1.price > h2.price;
    lh = h1.price < h2.price;
    events.push({ kind: hh ? 'HH' : lh ? 'LH' : 'HH', time: h1.time, price: h1.price, note: hh ? 'سقف بالاتر' : lh ? 'سقف پایین‌تر' : 'سقف برابر' });
  }
  if (l1 && l2) {
    hl = l1.price > l2.price;
    ll = l1.price < l2.price;
    events.push({ kind: hl ? 'HL' : ll ? 'LL' : 'HL', time: l1.time, price: l1.price, note: hl ? 'کف بالاتر' : ll ? 'کف پایین‌تر' : 'کف برابر' });
  }

  let trend: StructureTrend = 'range';
  if (hh === true && hl === true) trend = 'up';
  else if (lh === true && ll === true) trend = 'down';

  // BOS: بسته‌شدن قیمت فراتر از آخرین سوینگ هم‌نوع در جهت روند
  let bos: 'bull' | 'bear' | null = null;
  const lastClose = candles[candles.length - 1].close;
  if (trend === 'up' && h1 && lastClose > h1.price) bos = 'bull';
  if (trend === 'down' && l1 && lastClose < l1.price) bos = 'bear';

  // CHoCH: اولین شکست خلاف جهت روند قبلی — دو گذار آخر ساختار را می‌سنجیم
  let choch: 'bull' | 'bear' | null = null;
  if (trend === 'down' && hl === true && lh === false && hh !== null) choch = 'bull';
  if (trend === 'up' && lh === true && ll === false && ll !== null) choch = 'bear';
  // ساختار رنج: عبور سوینگ معکوس بدون تراز کامل
  if (trend === 'range' && hh === true && hl === true) choch = choch ?? 'bull';
  if (trend === 'range' && lh === true && ll === true) choch = choch ?? 'bear';

  // Liquidity Sweep (Stop Hunt): فتیله از سوینگ عبور کند ولی بسته‌شدن برنگردد بیرون
  const sweeps: StructureResult['sweeps'] = [];
  const recent = candles.slice(-10);
  for (const s of [...highs.slice(-4), ...lows.slice(-4)]) {
    const sIdxInRecent = recent.findIndex((c) => c.time === s.time);
    for (let j = sIdxInRecent + 1; j < recent.length; j++) {
      const c = recent[j];
      if (s.kind === 'high' && c.high > s.price && c.close < s.price) {
        sweeps.push({ kind: 'bear', price: s.price, time: c.time });
        events.push({ kind: 'SWEEP', time: c.time, price: s.price, note: 'شکار استاپ بالای سقف (بازگشت زیر سوینگ)' });
        break;
      }
      if (s.kind === 'low' && c.low < s.price && c.close > s.price) {
        sweeps.push({ kind: 'bull', price: s.price, time: c.time });
        events.push({ kind: 'SWEEP', time: c.time, price: s.price, note: 'شکار استاپ زیر کف (بازگشت بالای سوینگ)' });
        break;
      }
    }
  }

  // Fair Value Gap: گپ ۳کندلی — تأیید پر شدن یا ماندن
  const fvg: FvgZone[] = [];
  if (candles.length >= 3) {
    const tail = candles.slice(-40);
    for (let i = 2; i < tail.length; i++) {
      const a = tail[i - 2], c = tail[i];
      if (c.low > a.high) fvg.push({ index: i, top: c.low, bottom: a.high, kind: 'bullish', filled: false });
      if (c.high < a.low) fvg.push({ index: i, top: a.low, bottom: c.high, kind: 'bearish', filled: false });
    }
    for (const z of fvg) {
      for (let j = z.index + 1; j < tail.length; j++) {
        const c = tail[j];
        if (z.kind === 'bullish' && c.low <= z.bottom) { z.filled = true; break; }
        if (z.kind === 'bearish' && c.high >= z.top) { z.filled = true; break; }
      }
    }
  }

  // Equal Highs / Lows — خوشه‌های هم‌سطح (تلورانس 0.15×ATR)
  const atr = atrSimple(candles, 14);
  const tol = atr !== null ? atr * 0.15 : null;
  const equalHighs: number[] = [];
  const equalLows: number[] = [];
  if (tol !== null) {
    const cluster = (arr: SwingPoint[], sink: number[]) => {
      const sorted = [...arr].sort((a, b) => a.price - b.price);
      for (let i = 1; i < sorted.length; i++) {
        if (sorted[i].price - sorted[i - 1].price <= tol) {
          sink.push(Number(((sorted[i].price + sorted[i - 1].price) / 2).toFixed(8)));
        }
      }
    };
    cluster(highs, equalHighs);
    cluster(lows, equalLows);
    if (equalHighs.length > 0) events.push({ kind: 'EQUAL_HIGHS', time: candles[candles.length - 1].time, price: equalHighs[equalHighs.length - 1], note: 'سقف‌های برابر — نقدینگی معلق بالا' });
    if (equalLows.length > 0) events.push({ kind: 'EQUAL_LOWS', time: candles[candles.length - 1].time, price: equalLows[equalLows.length - 1], note: 'کف‌های برابر — نقدینگی معلق پایین' });
  }

  // حمایت/مقاومت نزدیک با شمارش برخورد
  const countTouches = (level: number, kind: 'high' | 'low'): number => {
    const tol2 = tol ?? 0;
    let n = 0;
    for (const c of candles.slice(-120)) {
      if (kind === 'high' && Math.abs(c.high - level) <= tol2) n += 1;
      if (kind === 'low' && Math.abs(c.low - level) <= tol2) n += 1;
    }
    return n;
  };
  const lastPrice = candles[candles.length - 1].close;
  let nearestResistance: StructureResult['nearestResistance'] = null;
  let nearestSupport: StructureResult['nearestSupport'] = null;
  for (const h of highs) {
    if (h.price > lastPrice && (!nearestResistance || h.price < nearestResistance.price)) {
      nearestResistance = { price: h.price, touches: countTouches(h.price, 'high') };
    }
  }
  for (const l of lows) {
    if (l.price < lastPrice && (!nearestSupport || l.price > nearestSupport.price)) {
      nearestSupport = { price: l.price, touches: countTouches(l.price, 'low') };
    }
  }

  const trendFa = trend === 'up' ? 'صعودی (HH/HL)' : trend === 'down' ? 'نزولی (LH/LL)' : 'رنج';
  const note = `ساختار ${trendFa} · BOS ${bos === 'bull' ? 'صعودی' : bos === 'bear' ? 'نزولی' : '—'} · CHoCH ${choch === 'bull' ? 'صعودی' : choch === 'bear' ? 'نزولی' : '—'} · Sweep ${sweeps.length} · FVG ${fvg.filter((z) => !z.filled).length} فعال`;

  return { trend, swings, lastEvents: events.slice(-6), bos, choch, sweeps, fvg, equalHighs, equalLows, nearestResistance, nearestSupport, note };
}
