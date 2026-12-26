// Writes the golden reference results from the LEGACY chart code (chart/legacy/index.html) for the fixtures.
// The rework (core) must reproduce them. Re-run only on purpose, e.g. after a deliberate rule change.
// Usage: node chart/test/make_golden.mjs
import { writeFileSync, mkdirSync } from 'node:fs';
import * as L from './adapters/legacy.mjs';
import { loadFixture, goldenPath, rng, lineKey } from './lib.mjs';

mkdirSync(goldenPath(''), { recursive: true });
export const MARKETS = ['GC', 'NG', 'M6', 'SYN'];
export const CLASSES = ['5', '1', 'q', 's'];

// random filter + view drawn from one seeded generator (shared with the tests through this module)
export function randomCase(r, fx, withAsOf) {
  const N = fx.bars.length;
  const l = new Set(CLASSES.filter(() => r() < 0.6)); if (!l.size) l.add('q');
  const s = new Set(['u', 'l'].filter(() => r() < 0.75)); if (!s.size) s.add('u');
  const ratio = [0, 0.15, 0.25][Math.floor(r() * 3)];
  const span = [20, 80, 250, 1250][Math.floor(r() * 4)];
  const a = Math.floor(r() * Math.max(1, N - span));
  const asOf = withAsOf ? Math.min(N - 1, a + Math.floor(span * 0.75)) : null;
  return { asOf, sel: { l, s, ratio }, view: { a, b: a + span } };
}
export const serialCase = c => ({ asOf: c.asOf, sel: { l: [...c.sel.l], s: [...c.sel.s], ratio: c.sel.ratio }, view: c.view });

if (import.meta.url === `file://${process.argv[1]}`) {
  for (const sym of MARKETS) {
    const fx = loadFixture(sym), N = fx.bars.length, out = { sym, sets: {} };
    for (const [dev, tols] of Object.entries(fx.sets)) {
      for (const [tol, set] of Object.entries(tols)) {
        const raw = L.decodeRows(set.l, { bars: fx.bars, tick: fx.tick });
        const id = `${dev}/${tol}`;
        // 1. decoded lines
        const decode = raw.map(l => [l.s, l.d, l.t, l.m, l.e, l.b, l.p]);
        // 2. visible lines for 50 random cases (25 full history, 25 as-of), seed per set
        const r = rng(42), visible = [];
        for (let k = 0; k < 50; k++) {
          const c = randomCase(r, fx, k >= 25);
          const lines = L.prepare(raw, { asOf: c.asOf, N });
          visible.push({ case: serialCase(c), keys: L.visible(lines, c.sel, c.view).map(lineKey).sort() });
        }
        // 3. snapshots on fixed days
        const days = [0.2, 0.35, 0.5, 0.65, 0.8].map(f => Math.floor(f * (N - 1)));
        const snapshot = days.map(D => ({ D, lines: raw.map(l => L.snapshot(l, D)).filter(Boolean).map(l => [lineKey(l), l.e, l.p]) }));
        // 4. signal days and seeded picks
        const byDay = L.signalDays(set, { bars: fx.bars, tick: fx.tick, ratio: 0.15 });
        const signals = [...byDay.entries()].sort((x, y) => x[0] - y[0]).map(([d, xs]) => [d, xs.map(x => [x.key, x.up, x.cls, x.ticks])]);
        const picks = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map(seed => L.pickSignal(byDay, rng(seed)));
        out.sets[id] = { n: raw.length, decode, visible, snapshot, signals, picks };
        console.log(sym, id, `${raw.length} Linien, ${byDay.size} Signaltage`);
      }
    }
    writeFileSync(goldenPath(`${sym}.json`), JSON.stringify(out));
  }
}
