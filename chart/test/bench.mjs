// Measurement (no test): time and memory for typical chart actions with the chosen implementation.
// Usage: node --expose-gc chart/test/bench.mjs   (IMPL=legacy|core, FULL_DIR = published chart files)
import { readFileSync, existsSync } from 'node:fs';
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

// core: per-tolerance v2 file (FULL_DIR/v2) decodes only the needed tolerance; legacy: whole file
const v2 = impl.decodeTolerance && existsSync(join(FULL_DIR, 'v2', `lines_${sym}_${dev}.txt`));
const text2 = v2 ? readFileSync(join(FULL_DIR, 'v2', `lines_${sym}_${dev}.txt`), 'utf8') : null;
const [file, tFile] = await atime(async () => v2 ? { [tol]: await impl.decodeTolerance(text2, tol) } : impl.decodeFile(text));
const [raw, tRows] = time(() => impl.decodeRows(file[tol].l, { bars, tick: mk.tick }));
const [, tPrep] = impl.prepare ? time(() => impl.prepare(raw, { asOf: null, N })) : [null, 0];
// lines for an as-of view: core uses its index and vertical culling with the chart's price box
function box(D, view) { let lo = Infinity, hi = -Infinity; for (let i = Math.max(0, view.a); i <= Math.min(D, view.b); i++) { lo = Math.min(lo, bars[i].l); hi = Math.max(hi, bars[i].h); } const pad = (hi - lo) * 0.06 || 1; return { y0: lo - pad, y1: hi + pad, lastBar: D }; }
const inView = (D, sel, view, prepared) => impl.linesInView ? impl.linesInView(raw, { asOf: D, N, sel, view, ...box(D, view) }) : impl.visible(prepared ?? impl.prepare(raw, { asOf: D, N }), sel, view);
const memLoaded = mb();

// 50 signal jumps: find signal days once, then per jump prepare the as-of lines and filter a 60/20 view
const sel = { l: new Set(['q']), s: new Set(['u', 'l']), ratio: 0.15 };
const [byDay, tSig] = time(() => impl.signalDays(file[tol], { bars, tick: mk.tick, ratio: 0.15 }));
const r = rng(1);
const [, tJumps] = time(() => {
  for (let k = 0; k < 50; k++) {
    const D = impl.pickSignal(byDay, r);
    inView(D, sel, { a: D - 60, b: D + 20 });
  }
});

// "< 3 M" on and off in an as-of view (only the filter changes, lines are prepared already)
const D = impl.pickSignal(byDay, rng(2)), lines = impl.prepare ? impl.prepare(raw, { asOf: D, N }) : null;
const view = { a: D - 60, b: D + 20 };
const [, tToggle] = time(() => {
  for (let k = 0; k < 10; k++) {
    inView(D, { ...sel, l: new Set(['q', 's']) }, view, lines);
    inView(D, sel, view, lines);
  }
});
const shown = inView(D, { ...sel, l: new Set(['q', 's']) }, view, lines).length;

const f = x => x.toFixed(0).padStart(7);
console.log(`Messung ${impl.name}, Markt ${sym}, Deviation ${dev}, ${tol} Ticks, Node ${process.version}${globalThis.gc ? '' : ' (ohne --expose-gc: Speicher ungenau)'}`);
console.log(`Datei entpacken (${v2 ? '1 Toleranz, v2' : 'alle 6 Toleranzen'})${v2 ? '      ' : '     '}${f(tFile)} ms   (${((v2 ? text2 : text).length / 2 ** 20).toFixed(1)} MB Text)`);
console.log(`Zeilen dekodieren (1 Toleranz)          ${f(tRows)} ms   (${raw.length} Linien)`);
console.log(`prepare ganze Historie                  ${f(tPrep)} ms`);
console.log(`Speicher nach Laden                     ${f(memLoaded - base)} MB`);
console.log(`Signaltage suchen                       ${f(tSig)} ms   (${byDay.size} Tage)`);
console.log(`50 Signal-Sprünge (prepare + Filter)    ${f(tJumps)} ms   (${(tJumps / 50).toFixed(0)} ms je Sprung)`);
console.log(`"< 3 M" 10× an/aus (nur Filter)         ${f(tToggle)} ms   (${shown} Linien im 60/20-Ausschnitt mit < 3 M)`);
console.log(`Speicher am Ende                        ${f(mb() - base)} MB`);
