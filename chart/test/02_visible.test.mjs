// 2. Visibility: the lines found for a view equal the brute-force filter; vertical culling may only drop lines
// whose drawn part lies completely above or below the price box.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { getImpl, has, skipUnless, loadFixture, loadGolden, rng, lineKey, refVisible, crossesBox } from './lib.mjs';
import { MARKETS, randomCase } from './make_golden.mjs';

const impl = await getImpl();

// lines in view through the implementation: core uses its time index, legacy prepares all lines and filters
function inView(raw, c, N, box) {
  if (has(impl, 'linesInView')) return impl.linesInView(raw, { asOf: c.asOf, N, sel: c.sel, view: c.view, ...box });
  return impl.visible(impl.prepare(raw, { asOf: c.asOf, N }), c.sel, c.view);
}
const unbounded = N => ({ y0: -Infinity, y1: Infinity, lastBar: N - 1 });
// price box of the view as the chart scales it: bar range up to the last shown bar, 6 % padding
function chartBox(bars, c) {
  const N = bars.length, lastBar = c.asOf === null ? N - 1 : c.asOf;
  let lo = Infinity, hi = -Infinity;
  for (let i = Math.max(0, c.view.a); i <= Math.min(lastBar, c.view.b); i++) { lo = Math.min(lo, bars[i].l); hi = Math.max(hi, bars[i].h); }
  if (!isFinite(lo)) { lo = bars[lastBar].l; hi = bars[lastBar].h; }
  const pad = (hi - lo) * 0.06 || 1;
  return { y0: lo - pad, y1: hi + pad, lastBar };
}

describe(`Sichtbarkeit (${impl.name})`, () => {
  const need = skipUnless(impl, 'decodeRows') || (!has(impl, 'linesInView') && skipUnless(impl, 'prepare', 'visible'));
  for (const sym of MARKETS) {
    const fx = loadFixture(sym), gold = loadGolden(`${sym}.json`), N = fx.bars.length;
    for (const [dev, tols] of Object.entries(fx.sets)) for (const [tol, set] of Object.entries(tols)) {
      const id = `${sym} ${dev}/${tol}`;
      it(`${id}: 50 Zufallsausschnitte = Golden`, { skip: need }, () => {
        const raw = impl.decodeRows(set.l, { bars: fx.bars, tick: fx.tick });
        const r = rng(42);
        gold.sets[`${dev}/${tol}`].visible.forEach(({ keys }, k) => {
          const c = randomCase(r, fx, k >= 25);
          assert.deepEqual(inView(raw, c, N, unbounded(N)).map(lineKey).sort(), keys, `Fall ${k}`);
        });
      });
      it(`${id}: 50 Zufallsausschnitte = Brute-Force-Filter (Länge, Seite, min_ratio, Zeitfenster)`, { skip: need }, () => {
        const raw = impl.decodeRows(set.l, { bars: fx.bars, tick: fx.tick });
        const r = rng(7);
        for (let k = 0; k < 50; k++) {
          const c = randomCase(r, fx, k % 2 === 1);
          const want = refVisible(raw, { asOf: c.asOf, N, sel: c.sel, view: c.view }).map(lineKey).sort();
          assert.deepEqual(inView(raw, c, N, unbounded(N)).map(lineKey).sort(), want, `Fall ${k}`);
        }
      });
      it(`${id}: vertikales Culling verliert keine Linie, die den Preisbereich schneidet`, { skip: need }, () => {
        const raw = impl.decodeRows(set.l, { bars: fx.bars, tick: fx.tick });
        const r = rng(99);
        for (let k = 0; k < 50; k++) {
          const c = randomCase(r, fx, k % 2 === 0), box = chartBox(fx.bars, c);
          const all = refVisible(raw, { asOf: c.asOf, N, sel: c.sel, view: c.view });
          const allKeys = new Set(all.map(lineKey));
          const must = all.filter(l => crossesBox(l, { asOf: c.asOf, N, view: c.view, ...box })).map(lineKey);
          const got = new Set(inView(raw, c, N, box).map(lineKey));
          for (const key of must) assert.ok(got.has(key), `Fall ${k}: Linie ${key} schneidet den Ausschnitt, fehlt aber`);
          for (const key of got) assert.ok(allKeys.has(key), `Fall ${k}: Linie ${key} gehört nicht in den Ausschnitt`);
        }
      });
    }
  }
});
