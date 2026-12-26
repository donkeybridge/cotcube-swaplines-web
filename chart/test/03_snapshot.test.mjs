// 3. As-of day: only touches up to D, >= 3 separate points (neighbour days count once), >= 8 days,
// a break on D itself stays visible (only b < D drops), anchor recomputed at the last known touch.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { getImpl, skipUnless, loadFixture, loadGolden, lineKey, refSnapshot, refDecodeRow } from './lib.mjs';
import { MARKETS } from './make_golden.mjs';

const impl = await getImpl();
const need = skipUnless(impl, 'decodeRows', 'snapshot');

describe(`Stichtag (${impl.name})`, () => {
  for (const sym of MARKETS) {
    const fx = loadFixture(sym), gold = loadGolden(`${sym}.json`);
    for (const [dev, tols] of Object.entries(fx.sets)) for (const [tol, set] of Object.entries(tols)) {
      const id = `${sym} ${dev}/${tol}`;
      it(`${id}: Stichtage = Golden`, { skip: need }, () => {
        const raw = impl.decodeRows(set.l, { bars: fx.bars, tick: fx.tick });
        for (const { D, lines } of gold.sets[`${dev}/${tol}`].snapshot) {
          assert.deepEqual(raw.map(l => impl.snapshot(l, D)).filter(Boolean).map(l => [lineKey(l), l.e, l.p]), lines, `D=${D}`);
        }
      });
      it(`${id}: Stichtage = Regel`, { skip: need }, () => {
        const raw = impl.decodeRows(set.l, { bars: fx.bars, tick: fx.tick }), N = fx.bars.length;
        for (const D of [0.25, 0.5, 0.75].map(f => Math.floor(f * (N - 1)))) {
          raw.forEach((l, k) => {
            const got = impl.snapshot(l, D), want = refSnapshot(l, D);
            assert.equal(!!got, !!want, `D=${D} Linie ${k}`);
            if (want) assert.deepEqual([got.t, got.e, got.b], [want.t, want.e, want.b], `D=${D} Linie ${k}`);
            if (want) assert.ok(Math.abs(got.p - want.p) < 1e-9, `Anker D=${D} Linie ${k}`);
          });
        }
      });
    }
  }

  describe('synthetische Fälle', () => {
    const fx = loadFixture('SYN'), rows = fx.sets['0.5-2'][5].l;
    const line = k => refDecodeRow(rows[k], fx.bars, fx.tick);
    const snap = (k, D) => impl.snapshot(line(k), D);

    it('erst mit dem dritten getrennten Punkt sichtbar', { skip: need }, () => {
      assert.equal(snap(0, 89), null, 'D=89: nur 2 Punkte (10, 50)');
      assert.deepEqual(snap(0, 90).t, [10, 50, 90]);
    });
    it('Nachbartag zählt nicht als eigener Punkt, verschiebt aber die letzte Berührung', { skip: need }, () => {
      const s = snap(0, 91);
      assert.deepEqual(s.t, [10, 50, 90, 91]);
      assert.equal(s.e, 91);
      assert.equal(snap(1, 199), null, 'Punkte 20, 21, 24, 26: Spanne 6 Tage < 8');
    });
    it('Anker wird am letzten bekannten Punkt neu berechnet', { skip: need }, () => {
      const l = line(0), s = snap(0, 90);
      assert.ok(Math.abs(s.p - (l.p - l.m * (l.e - 90))) < 1e-9);
    });
    it('Bruch am Stichtag bleibt sichtbar, Bruch davor nicht', { skip: need }, () => {
      assert.ok(snap(0, 121), 'D = Bruchtag 121');
      assert.equal(snap(0, 122), null, 'D = 122, Bruch am Vortag');
    });
  });
});
