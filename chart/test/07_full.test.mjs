// Slow full test against all published chart files (FULL=1, directory FULL_DIR): every market, deviation and
// tolerance decodes completely; with IMPL=core the decoded lines must equal the legacy decoder's.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { getImpl, skipUnless, FULL, FULL_DIR, IMPL } from './lib.mjs';
import * as legacy from './adapters/legacy.mjs';

const impl = await getImpl();
const off = !FULL ? 'nur mit FULL=1' : !existsSync(join(FULL_DIR, 'markets.json')) ? `keine Daten in ${FULL_DIR}` : false;
const markets = off ? [] : JSON.parse(readFileSync(join(FULL_DIR, 'markets.json'), 'utf8')).map(m => m.sym);

describe(`Volltest (${impl.name})`, { skip: off }, () => {
  for (const sym of markets) {
    it(`${sym}: alle Deviations und Toleranzen vollständig dekodierbar`, { skip: skipUnless(impl, 'decodeFile', 'decodeRows') }, async () => {
      const mk = JSON.parse(readFileSync(join(FULL_DIR, `market_${sym}.json`), 'utf8'));
      const bars = mk.bars.map(([d, o, h, l, c]) => ({ d, o, h, l, c }));
      for (const dev of ['0-0', '0.5-2', '1-4']) {
        const text = readFileSync(join(FULL_DIR, `lines_${sym}_${dev}.txt`), 'utf8');
        const file = await impl.decodeFile(text);
        assert.deepEqual(Object.keys(file).sort(), ['1', '10', '2', '20', '5', '50'], `${dev}: Toleranzen`);
        for (const [tol, set] of Object.entries(file)) {
          assert.equal(set.l.length, set.n, `${dev}/${tol}: Anzahl`);
          const raw = impl.decodeRows(set.l, { bars, tick: mk.tick });
          assert.ok(raw.every(l => l.e < bars.length && (l.b == null || l.b < bars.length)), `${dev}/${tol}: Indizes`);
          if (IMPL !== 'legacy') {
            const ref = legacy.decodeRows((await legacy.decodeFile(text))[tol].l, { bars, tick: mk.tick });
            assert.deepEqual(raw.map(l => [l.s, l.d, l.t, l.m, l.e, l.b, l.p]), ref.map(l => [l.s, l.d, l.t, l.m, l.e, l.b, l.p]), `${dev}/${tol}`);
          }
        }
      }
    });
  }
});
