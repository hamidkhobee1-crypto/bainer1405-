import { pickExactClosedCandle, pickApproximateCandle, periodMsOf } from '../src/engine/settlement';
import type { Candle, SignalPeriod } from '../src/types/trading';

let passed = 0;
let failed = 0;
function assert(name: string, condition: boolean) {
  if (condition) { passed++; console.log(`PASS ${name}`); }
  else { failed++; console.error(`FAIL ${name}`); }
}
const base = 1_800_000_000_000;
const candle = (time: number): Candle => ({ time, open: 100, high: 102, low: 98, close: 101, volume: 10 });

assert('5m duration', periodMsOf('5m') === 300_000);
assert('15m duration', periodMsOf('15m') === 900_000);

const target15 = candle(base);
const next5 = candle(base + 300_000);
const next15 = candle(base + 900_000);
assert(
  '15m target is not considered closed by a 5m successor before close',
  pickExactClosedCandle([target15, next5], base, base + 900_000, base + 300_000, '15m') === undefined
);
assert(
  '15m target is confirmed by a 15m successor',
  pickExactClosedCandle([target15, next15], base, base + 900_000, base + 900_000, '15m')?.time === base
);
assert(
  '15m target is confirmed after REST finalization delay',
  pickExactClosedCandle([target15], base, base + 900_000, base + 903_500, '15m')?.time === base
);
assert(
  '5m target is confirmed by a 5m successor',
  pickExactClosedCandle([candle(base), next5], base, base + 300_000, base + 300_000, '5m')?.time === base
);
assert(
  'approximate candle allows small timestamp drift after close',
  pickApproximateCandle([candle(base + 20_000)], base, '15m', base + 923_500)?.time === base + 20_000
);
assert(
  'approximate candle never substitutes adjacent interval',
  pickApproximateCandle([candle(base + 900_000)], base, '15m', base + 1_900_000) === undefined
);

console.log(`\n${passed} PASS / ${failed} FAIL`);
process.exit(failed ? 1 : 0);
