// 1. Format: decoding the published files gives exactly the lines; a future per-tolerance format round-trips.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { getImpl, skipUnless, loadFixture, fixtureText, loadGolden, refDecodeRow, touches } from './lib.mjs';
import { MARKETS } from './make_golden.mjs';

const impl = await getImpl();

describe(`Format (${impl.name})`, () => {
  for (const sym of ['GC', 'NG', 'M6']) {
    it(`${sym}: decodeFile liest die veröffentlichte Datei (base64 + gzip) unverändert`, { skip: skipUnless(impl, 'decodeFile') }, async () => {
      const fx = loadFixture(sym), dev = Object.keys(fx.sets)[0];
      const got = await impl.decodeFile(fixtureText(`${sym}_${dev}.txt`));
      assert.deepEqual(got, JSON.parse(JSON.stringify(fx.sets[dev])));
    });
  }

  for (const sym of MARKETS) {
    const fx = loadFixture(sym), gold = loadGolden(`${sym}.json`);
    for (const [dev, tols] of Object.entries(fx.sets)) for (const [tol, set] of Object.entries(tols)) {
      const id = `${sym} ${dev}/${tol}`;
      it(`${id}: Dekodierung = Golden (Seite, Richtung, Berührungen, Steigung, Bruch, Anker)`, { skip: skipUnless(impl, 'decodeRows') }, () => {
        const raw = impl.decodeRows(set.l, { bars: fx.bars, tick: fx.tick });
        assert.equal(raw.length, set.n);
        assert.deepEqual(raw.map(l => [l.s, l.d, l.t, l.m, l.e, l.b, l.p]), gold.sets[`${dev}/${tol}`].decode);
      });
      it(`${id}: Dekodierung = Regel (Steigung = Ticks × Tickgröße, Anker = Hoch/Tief am letzten Punkt)`, { skip: skipUnless(impl, 'decodeRows') }, () => {
        const raw = impl.decodeRows(set.l, { bars: fx.bars, tick: fx.tick });
        set.l.forEach((row, k) => {
          const ref = refDecodeRow(row, fx.bars, fx.tick), l = raw[k];
          assert.deepEqual([l.s, l.d, l.t, l.e, l.b], [ref.s, ref.d, ref.t, ref.e, ref.b], `Zeile ${k}`);
          assert.ok(Math.abs(l.m - ref.m) <= 1e-12 * Math.max(1, Math.abs(ref.m)), `Steigung Zeile ${k}`);
          assert.equal(l.p, l.s === 'l' ? fx.bars[l.e].l : fx.bars[l.e].h, `Anker Zeile ${k}`);
        });
      });
    }
  }

  it('Berührungen: erster Index + Abstände werden aufsummiert', () => {
    assert.deepEqual(touches([10, 40, 40, 1]), [10, 50, 90, 91]);
  });

  // planned: one file per market and deviation, each tolerance decodable on its own (index + separate gzip blocks)
  for (const sym of ['GC', 'M6']) {
    it(`${sym}: pro-Toleranz-Format, Kodieren → Dekodieren jeder einzelnen Toleranz = Original`, { skip: skipUnless(impl, 'encodeTolerances', 'decodeTolerance') }, async () => {
      const fx = loadFixture(sym), dev = Object.keys(fx.sets)[0], sets = fx.sets[dev];
      const bytes = await impl.encodeTolerances(sets);
      for (const tol of Object.keys(sets)) assert.deepEqual(await impl.decodeTolerance(bytes, tol), sets[tol], `Toleranz ${tol}`);
      assert.equal(await impl.decodeTolerance(bytes, '999'), null, 'unbekannte Toleranz');
    });
  }
});
