// Measurement (no test): time and memory for typical chart actions with the chosen implementation.
// Usage: node --expose-gc chart/test/bench.mjs   (IMPL=legacy|core, FULL_DIR = published chart files)
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { getImpl, FULL_DIR, rng } from './lib.mjs';

const impl = await getImpl();
const gc = () => globalThis.gc?.();
const mb = () => { gc(); return process.memoryUsage().heapUsed / 2 ** 20; };
const time = (fn) => { const t = performance.now(); const r = fn(); return [r, performance.now() - t]; };
const atime = async (fn) => { const t = performance.now(); const r = await fn(); return [r, performance.now() - t]; };

const sym = process.env.SYM || 'ES', dev = '0.5-2', tol = '5';
const base = mb();
const mk = JSON.parse(readFileSync(join(FULL_DIR, `market_${sym}.json`), 'utf8'));
const bars = mk.bars.map(([d, o, h, l, c]) => ({ d, o, h, l, c })), N = bars.length;
const text = readFileSync(join(FULL_DIR, `lines_${sym}_${dev}.txt`), 'utf8');

const [file, tFile] = await atime(() => impl.decodeFile(text));
const [raw, tRows] = time(() => impl.decodeRows(file[tol].l, { bars, tick: mk.tick }));
const [, tPrep] = time(() => impl.prepare(raw, { asOf: null, N }));
const memLoaded = mb();

// 50 signal jumps: find signal days once, then per jump prepare the as-of lines and filter a 60/20 view
const sel = { l: new Set(['q']), s: new Set(['u', 'l']), ratio: 0.15 };
const [byDay, tSig] = time(() => impl.signalDays(file[tol], { bars, tick: mk.tick, ratio: 0.15 }));
const r = rng(1);
const [, tJumps] = time(() => {
  for (let k = 0; k < 50; k++) {
    const D = impl.pickSignal(byDay, r);
    impl.visible(impl.prepare(raw, { asOf: D, N }), sel, { a: D - 60, b: D + 20 });
  }
});

// "< 3 M" on and off in an as-of view (only the filter changes, lines are prepared already)
const D = impl.pickSignal(byDay, rng(2)), lines = impl.prepare(raw, { asOf: D, N });
const view = { a: D - 60, b: D + 20 };
const [, tToggle] = time(() => {
  for (let k = 0; k < 10; k++) {
    impl.visible(lines, { ...sel, l: new Set(['q', 's']) }, view);
    impl.visible(lines, sel, view);
  }
});
const shown = impl.visible(lines, { ...sel, l: new Set(['q', 's']) }, view).length;

const f = x => x.toFixed(0).padStart(7);
console.log(`Messung ${impl.name}, Markt ${sym}, Deviation ${dev}, ${tol} Ticks, Node ${process.version}${globalThis.gc ? '' : ' (ohne --expose-gc: Speicher ungenau)'}`);
console.log(`Datei entpacken (alle 6 Toleranzen)     ${f(tFile)} ms   (${(text.length / 2 ** 20).toFixed(1)} MB Text)`);
console.log(`Zeilen dekodieren (1 Toleranz)          ${f(tRows)} ms   (${raw.length} Linien)`);
console.log(`prepare ganze Historie                  ${f(tPrep)} ms`);
console.log(`Speicher nach Laden                     ${f(memLoaded - base)} MB`);
console.log(`Signaltage suchen                       ${f(tSig)} ms   (${byDay.size} Tage)`);
console.log(`50 Signal-Sprünge (prepare + Filter)    ${f(tJumps)} ms   (${(tJumps / 50).toFixed(0)} ms je Sprung)`);
console.log(`"< 3 M" 10× an/aus (nur Filter)         ${f(tToggle)} ms   (${shown} Linien im 60/20-Ausschnitt mit < 3 M)`);
console.log(`Speicher am Ende                        ${f(mb() - base)} MB`);
