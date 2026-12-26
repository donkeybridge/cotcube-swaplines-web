// 8. Data (phase 1): adjustment factor per roll segment, nominal prices, contract table, per-tolerance file format.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { getImpl, skipUnless, loadFixture, here, FULL, FULL_DIR } from './lib.mjs';

const impl = await getImpl();
const pipeline = join(here, '..', '..', 'pipeline');
const contracts = JSON.parse(readFileSync(join(pipeline, 'contracts.json'), 'utf8'));
// raw contract closes sampled from bardata on n1h01 (make_raw_samples.rb): { sym: [[date, contract, close], ...] }
const samplesFile = join(here, 'fixtures', 'raw_samples.json');
const samples = existsSync(samplesFile) ? JSON.parse(readFileSync(samplesFile, 'utf8')) : null;
// rolls with factor as written by the new pack.rb: { sym: { tick, tick_value, rolls: [[date, from, to, factor], ...] } }
const metaFile = join(here, 'fixtures', 'meta_v2.json');
const metaV2 = existsSync(metaFile) ? JSON.parse(readFileSync(metaFile, 'utf8')) : null;

const MARKETS44 = 'A6 B6 D6 E6 J6 M6 N6 S6 T6 DX ZT ZF ZN TN ES NQ YM QR EW VI ZC ZS ZW KE ZL ZM CC CT KC SB OJ LS CL HO RB NG HE LE GF GC SI HG PL PA'.split(' ');

describe('Kontrakt-Tabelle (pipeline/contracts.json)', () => {
  it('enthält genau die 44 Märkte', () => {
    assert.deepEqual(Object.keys(contracts).filter(k => !k.startsWith('_')).sort(), [...MARKETS44].sort());
  });
  for (const sym of MARKETS44) it(`${sym}: kleinere Kontrakte als Bruchteil in (0, 1), Margin-Schätzung > 0`, () => {
    const c = contracts[sym];
    assert.ok(c.margin_pct > 0 && c.margin_pct < 100);
    c.small.forEach(([name, f]) => { assert.ok(typeof name === 'string' && name.length); assert.ok(f > 0 && f < 1, `${name}: ${f}`); });
  });
});

describe(`Anpassungsfaktor (${impl.name})`, () => {
  const skip = !metaV2 ? 'fixtures/meta_v2.json fehlt (make_fixtures nach neuem pack.rb)' : skipUnless(impl, 'factorAt', 'nominal');

  for (const sym of ['GC', 'NG', 'M6']) {
    it(`${sym}: jeder Rollabschnitt hat einen Faktor > 0, der erste beginnt am ersten Tag`, { skip }, () => {
      const fx = loadFixture(sym), m = metaV2[sym];
      assert.equal(m.rolls[0][0], fx.bars[0].d);
      m.rolls.forEach(r => assert.ok(r[3] > 0, `${r[0]}: Faktor ${r[3]}`));
    });
    it(`${sym}: angepasster Schluss / Faktor = Rohkurs des damaligen Kontrakts (±1 Tick)`, { skip: skip || (!samples && 'fixtures/raw_samples.json fehlt') }, () => {
      const fx = loadFixture(sym), m = metaV2[sym], idx = new Map(fx.bars.map((b, i) => [b.d, i]));
      for (const [d, contract, raw] of samples[sym]) {
        const i = idx.get(d);
        assert.ok(i !== undefined, `${d} fehlt in den Kursen`);
        const got = impl.nominal(fx.bars[i].c, impl.factorAt(m.rolls, fx.bars, i));
        assert.ok(Math.abs(got - raw) <= m.tick * 1.0001, `${sym} ${d} ${contract}: ${got} statt ${raw}`);
      }
    });
    it(`${sym}: Faktor ist innerhalb eines Rollabschnitts konstant und wechselt genau am Rolltag`, { skip }, () => {
      const fx = loadFixture(sym), m = metaV2[sym];
      const days = new Map(m.rolls.map(r => [r[0], r[3]]));
      let cur = m.rolls[0][3];
      fx.bars.forEach((b, i) => {
        if (days.has(b.d)) cur = days.get(b.d);
        assert.equal(impl.factorAt(m.rolls, fx.bars, i), cur, `${b.d}`);
      });
    });
  }

  it('Tickwert und Multiplikator: Multiplikator = Tickwert / Tickgröße', { skip: !metaV2 ? 'fixtures/meta_v2.json fehlt' : skipUnless(impl, 'contractInfo') }, () => {
    for (const sym of ['GC', 'NG', 'M6']) {
      const c = impl.contractInfo(metaV2[sym]);
      assert.ok(c.tickValue > 0);
      assert.ok(Math.abs(c.multiplier - c.tickValue / c.tick) < 1e-9 * c.multiplier);
    }
  });
});

describe(`Pro-Toleranz-Format, echte Dateien (${impl.name})`, () => {
  // FULL=1: every new lines file in FULL_DIR/v2 decodes per tolerance to the same rows as the old whole file
  it('alle Märkte: neue Datei je Toleranz = alte Datei', { skip: !FULL ? 'nur mit FULL=1' : skipUnless(impl, 'decodeTolerance', 'decodeFile') }, async () => {
    const newDir = join(FULL_DIR, 'v2');
    const markets = JSON.parse(readFileSync(join(FULL_DIR, 'markets.json'), 'utf8')).map(m => m.sym);
    for (const sym of markets) for (const dev of ['0-0', '0.5-2', '1-4']) {
      const old = await impl.decodeFile(readFileSync(join(FULL_DIR, `lines_${sym}_${dev}.txt`), 'utf8'));
      const text = readFileSync(join(newDir, `lines_${sym}_${dev}.txt`), 'utf8');
      for (const tol of Object.keys(old)) assert.deepEqual(await impl.decodeTolerance(text, tol), old[tol], `${sym} ${dev} ${tol}`);
    }
  });
});
