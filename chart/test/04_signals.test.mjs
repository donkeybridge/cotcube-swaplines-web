// 4. Signal search ("Zufallsdatum mit Signal"): strong line near the price. Only falling resistance (uf) and
// rising support (lr), longer than 63 days, min_ratio met; "near" = within half the 20-day average range,
// first day entering the zone (the touch day counts); breaks are no signals; 2010–2020 only.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { getImpl, skipUnless, loadFixture, loadGolden, rng, touches, separatePoints, minRatio } from './lib.mjs';
import { MARKETS } from './make_golden.mjs';

const impl = await getImpl();
const need = skipUnless(impl, 'signalDays');

// reference written from the rules above
function refSignals(set, { bars, tick, ratio }) {
  const N = bars.length;
  let a = bars.findIndex(b => b.d >= '2010-01-01'), z = bars.findLastIndex(b => b.d <= '2020-12-31');
  if (a < 0 || z < a) { a = 0; z = N - 1; }
  const avg = bars.map((_, i) => { let s = 0, n = 0; for (let j = Math.max(0, i - 19); j <= i; j++) { s += bars[j].h - bars[j].l; n++; } return s / n; });
  const out = new Map();
  for (const [sd, td, mt, bd] of set.l) {
    if (sd !== 'uf' && sd !== 'lr') continue;
    const t = touches(td), e = t[t.length - 1], b = bd == null ? null : e + bd, m = mt * tick, up = sd === 'uf';
    const p = up ? bars[e].h : bars[e].l;
    let near = false;
    for (let d = t[0]; d <= Math.min(b ?? N - 1, z); d++) {
      const known = t.filter(j => j <= d), len = known[known.length - 1] - known[0];
      if (separatePoints(known) < 3 || len <= 63 || minRatio(known) < ratio - 1e-9) continue;
      if (d === b) break;
      const line = p - m * (e - d), dist = up ? line - bars[d].h : bars[d].l - line;
      const isNear = dist >= 0 && dist <= avg[d] / 2;
      if (isNear && !near && d >= a) { if (!out.has(d)) out.set(d, []); out.get(d).push(`${sd}${t[0]}${m}`); }
      near = isNear;
    }
  }
  return out;
}
const asKeys = byDay => [...byDay.entries()].sort((x, y) => x[0] - y[0]).map(([d, xs]) => [d, xs.map(x => x.key ?? x).sort()]);

describe(`Signalsuche (${impl.name})`, () => {
  for (const sym of MARKETS) {
    const fx = loadFixture(sym), gold = loadGolden(`${sym}.json`);
    for (const [dev, tols] of Object.entries(fx.sets)) for (const [tol, set] of Object.entries(tols)) {
      const id = `${sym} ${dev}/${tol}`, g = gold.sets[`${dev}/${tol}`];
      it(`${id}: Signaltage = Golden`, { skip: need }, () => {
        const byDay = impl.signalDays(set, { bars: fx.bars, tick: fx.tick, ratio: 0.15 });
        assert.deepEqual([...byDay.entries()].sort((x, y) => x[0] - y[0]).map(([d, xs]) => [d, xs.map(x => [x.key, x.up, x.cls, x.ticks])]), g.signals);
      });
      it(`${id}: Signaltage = Regel`, { skip: need }, () => {
        const byDay = impl.signalDays(set, { bars: fx.bars, tick: fx.tick, ratio: 0.15 });
        assert.deepEqual(asKeys(byDay), asKeys(refSignals(set, { bars: fx.bars, tick: fx.tick, ratio: 0.15 })));
      });
      it(`${id}: Auswahl mit festem Zufall reproduzierbar (= Golden)`, { skip: skipUnless(impl, 'signalDays', 'pickSignal') }, () => {
        const byDay = impl.signalDays(set, { bars: fx.bars, tick: fx.tick, ratio: 0.15 });
        assert.deepEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map(seed => impl.pickSignal(byDay, rng(seed))), g.picks);
        for (const seed of [11, 12, 13]) assert.equal(impl.pickSignal(byDay, rng(seed)), impl.pickSignal(byDay, rng(seed)));
      });
      it(`${id}: nur fallende Widerstände und steigende Unterstützungen, nie am Bruchtag`, { skip: need }, () => {
        const byDay = impl.signalDays(set, { bars: fx.bars, tick: fx.tick, ratio: 0.15 });
        const rows = new Map(set.l.map(r => [`${r[0]}${touches(r[1])[0]}${r[2] * fx.tick}`, r]));
        for (const [d, xs] of byDay) for (const x of xs) {
          const r = rows.get(x.key.replace(/^(.)(.)/, '$1$2'));
          assert.ok(r, `Linie ${x.key} unbekannt`);
          assert.ok(r[0] === 'uf' || r[0] === 'lr', `${x.key}: ${r[0]} ist keine Signal-Linie`);
          if (r[3] != null) assert.ok(d < touches(r[1]).at(-1) + r[3], `${x.key}: Signal am oder nach dem Bruch`);
        }
      });
    }
  }

  it('synthetisch: steigender Widerstand und fallende Unterstützung liefern nie Signale', { skip: need }, () => {
    const fx = loadFixture('SYN'), set = fx.sets['0.5-2'][5];
    const byDay = impl.signalDays(set, { bars: fx.bars, tick: fx.tick, ratio: 0 });
    for (const xs of byDay.values()) for (const x of xs) assert.ok(!/^(ur|lf)/.test(x.key), x.key);
  });
  it('ohne Signal liefert die Auswahl nichts', { skip: skipUnless(impl, 'pickSignal') }, () => {
    assert.equal(impl.pickSignal(new Map(), rng(1)), null);
  });
});
