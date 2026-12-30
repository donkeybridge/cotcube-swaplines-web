import test from 'node:test';
import assert from 'node:assert/strict';
import { cotNow, daysBehind, groupOf, setups, breakfastOf } from '../breakfast.mjs';

const line = (sd, t, p, m, b = null) => ({ s: sd[0], d: sd[1], t, m, e: t.at(-1), b, p, log: false });
const flat = n => Array.from({ length: n }, (_, i) => ({ d: new Date(Date.UTC(2020, 0, 1 + i)).toISOString().slice(0, 10), o: 100, h: 101, l: 99, c: 100 }));

test('COT counts from Friday on, for three weeks, and never before it was published', () => {
  const rows = [['2026-12-01', 10], ['2026-12-15', -10]];
  assert.deepEqual(cotNow(rows, '2026-12-17'), { n: 10, date: '2026-12-01' });
  assert.deepEqual(cotNow(rows, '2026-12-18'), { n: -10, date: '2026-12-15' });
  assert.equal(cotNow(rows, '2027-01-20'), null);
  assert.equal(cotNow(undefined, '2026-12-18'), null);
});
test('age of the prices in trading days: yesterday evening is not late, weekends do not count', () => {
  assert.equal(daysBehind('2026-12-28', '2026-12-29'), 0);
  assert.equal(daysBehind('2026-12-24', '2026-12-28'), 0); // Christmas
  assert.equal(daysBehind('2026-12-24', '2026-12-29'), 1);
  assert.equal(daysBehind('2026-12-18', '2026-12-21'), 0);
});
test('setups: resistance above is long, support below is short, distance in daily ranges for the next day', () => {
  const bars = flat(120), raw = [line('uf', [10, 50, 100], 104, -0.1), line('lr', [10, 50, 100], 94, 0.1), line('ur', [10, 50, 100], 101, 0.1)];
  const s = setups(raw, bars, 119, 2);
  assert.equal(s.long.dir, 'long'); assert.ok(Math.abs(s.long.next - (104 - 0.1 * 20)) < 1e-9); assert.ok(Math.abs(s.long.dist - 1) < 1e-9);
  assert.ok(Math.abs(s.short.next - 96) < 1e-9); assert.equal(s.broken.length, 0);
});
test('a line broken by the last candle is reported as broken and no longer as an entry; older breaks are gone', () => {
  const bars = flat(120);
  const s = setups([line('uf', [10, 50, 100], 101, -0.1, 119)], bars, 119, 2);
  assert.equal(s.long, null); assert.equal(s.broken[0].dir, 'long');
  assert.equal(setups([line('uf', [10, 50, 100], 101, -0.1, 118)], bars, 119, 2).broken.length, 0);
});
test('groups', () => {
  const m = (l, b = []) => ({ long: l == null ? null : { dist: l }, short: null, broken: b });
  assert.deepEqual([m(5, [{}]), m(0.9), m(1.5), m(3), m(null)].map(groupOf), [0, 1, 2, 3, 3]);
});
test('no look-ahead: candles after the day change nothing', () => {
  const seed = Array.from({ length: 300 }, (_, i) => { const c = 100 + 8 * Math.sin(i / 9) + i / 40; return [new Date(Date.UTC(2020, 0, 1 + i)).toISOString().slice(0, 10), c - .3, c + 1, c - 1, c]; });
  const rows = [['uf', [100, 60, 57], -1000, 20], ['lr', [80, 57, 57], 1000, null]];
  const mk = bars => ({ sym: 'XX', name: 'x', cat: 'y', dec: 2, tick: 0.01, multiplier: 10, rolls: [['2020-01-01', null, 'XXH20', 2]], bars });
  const run = bars => breakfastOf({ mk: mk(bars), set: { n: 2, l: rows }, tol: 0.03, day: 250 });
  const a = run(seed), b = run(seed.map((x, i) => i > 250 ? [x[0], 500, 900, 1, 700] : x));
  assert.deepEqual(a, b); assert.equal(a.close, seed[250][4] / 2);
});
