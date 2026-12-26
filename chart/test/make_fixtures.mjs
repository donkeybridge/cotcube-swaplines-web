// Builds the small test fixtures from the published chart data (run once; fixtures are kept in the repo).
// Usage: node chart/test/make_fixtures.mjs [dir with market_*.json and lines_*.txt]
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import * as legacy from './adapters/legacy.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const src = process.argv[2] || '/tmp/claude-1001/-usr-home-pope/82aa3145-f94c-4ed3-8163-1bf21bd192a0/scratchpad/v2';
const out = join(here, 'fixtures');
mkdirSync(out, { recursive: true });

// subset: lines whose first touch lies in 2008..2013 (indices stay valid because all bars are kept)
const SUBSET = { from: '2008-01-01', to: '2013-12-31' };
const PICK = { GC: { '0.5-2': [2, 5], '0-0': [5] }, NG: { '0.5-2': [5] }, M6: { '0.5-2': [5, 20] } };

for (const [sym, devs] of Object.entries(PICK)) {
  const mk = JSON.parse(readFileSync(join(src, `market_${sym}.json`), 'utf8'));
  const a = mk.bars.findIndex(b => b[0] >= SUBSET.from), z = mk.bars.findLastIndex(b => b[0] <= SUBSET.to);
  const sets = {};
  for (const [dev, tols] of Object.entries(devs)) {
    const file = await legacy.decodeFile(readFileSync(join(src, `lines_${sym}_${dev}.txt`), 'utf8'));
    sets[dev] = {};
    for (const t of tols) {
      const rows = file[t].l.filter(([, td]) => td[0] >= a && td[0] <= z);
      sets[dev][t] = { n: rows.length, l: rows };
    }
  }
  const fx = { sym, name: mk.name, tick: mk.tick, dec: mk.dec, subset: SUBSET, bars: mk.bars, rolls: mk.rolls, sets };
  writeFileSync(join(out, `${sym}.json`), JSON.stringify(fx));
  // one encoded file per market in the published format (base64 of gzipped JSON) for the format tests
  const dev = Object.keys(sets)[0];
  writeFileSync(join(out, `${sym}_${dev}.txt`), gzipSync(JSON.stringify(sets[dev]), { level: 9 }).toString('base64'));
  console.log(sym, Object.entries(sets).map(([d, s]) => `${d}: ${Object.entries(s).map(([t, x]) => `${t}T=${x.n}`).join(' ')}`).join(' | '));
}

// synthetic market: 200 flat-ish bars and hand-made lines that hit the snapshot / signal rules on purpose
const bars = [];
for (let i = 0; i < 200; i++) {
  const mid = 100 + 5 * Math.sin(i / 9);
  bars.push([`2015-${String(1 + Math.floor(i / 28)).padStart(2, '0')}-${String(1 + (i % 28)).padStart(2, '0')}`,
    +mid.toFixed(2), +(mid + 1).toFixed(2), +(mid - 1).toFixed(2), +mid.toFixed(2)]);
}
// rows: [side+dir, first touch + deltas, slope in ticks per day, break - last touch]
const rows = [
  ['uf', [10, 40, 40, 1], -2, 30],   // touches 10, 50, 90, 91 (91 = neighbour of 90): 3 separate points, break at 121
  ['lr', [20, 1, 3, 2], 1, null],    // touches 20, 21, 24, 26: span 6 < 8 days -> never visible
  ['lr', [30, 35, 35], 1.5, 0],      // touches 30, 65, 100, break on the last touch day (degenerate, bd = 0)
  ['uf', [5, 50, 30, 25], -1, 10],   // touches 5, 55, 85, 110: span 105 days (signal length), break at 120
  ['ur', [0, 60, 60], 3, null],      // upper rising: never a signal line
  ['lf', [2, 70, 70], -3, 5],        // lower falling: never a signal line
];
writeFileSync(join(out, 'SYN.json'), JSON.stringify({
  sym: 'SYN', name: 'Synthetic', tick: 0.01, dec: 2, bars, rolls: [[bars[0][0], null, 'SYNH15']],
  sets: { '0.5-2': { 5: { n: rows.length, l: rows } } },
}));
console.log('SYN', rows.length, 'Linien');
