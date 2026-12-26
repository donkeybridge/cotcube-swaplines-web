// Legacy adapter: pulls the pure functions out of chart/legacy/index.html (the published chart before the rework)
// and exposes them with explicit parameters instead of page globals. Nothing is re-implemented here.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const html = readFileSync(join(here, '..', '..', 'legacy', 'index.html'), 'utf8');

const grab = (re, what) => {
  const m = html.match(re);
  if (!m) throw new Error(`legacy adapter: ${what} not found in legacy/index.html`);
  return m[0];
};

const snapshotSrc = grab(/const snapshot = \(l, D\) => \{[\s\S]*?\n\};\n/, 'snapshot');
const prepareSrc = grab(/const prepare = raw => [\s\S]*?\n\}\);\n/, 'prepare');
const visibleExpr = grab(/lines\.filter\(l => sel\.l\.has\(l\.cls\)[^\n]*?\);/, 'visible filter');
const rowSrc = grab(/\(\[sd, td, m, bd\]\) => \{\n\s*const tt = \[\];[\s\S]*?\n\s*\}/, 'row decoder');
const signalFn = grab(/async function randomSignal\(\) \{[\s\S]*?\n\}\n/, 'randomSignal');
const signalBody = signalFn.slice(signalFn.indexOf('let a = bars'), signalFn.indexOf('  const days = [...byDay.keys()];'));
const pickSrc = grab(/const day = days\[Math\.floor\(Math\.random\(\) \* days\.length\)\]/, 'signal pick');
if (!signalBody.includes('byDay')) throw new Error('legacy adapter: signal body incomplete');

export const name = 'legacy';

export const snapshot = new Function(`${snapshotSrc}; return snapshot;`)();

// prepare(raw, { asOf, N }) -> prepared line objects (as the page holds them in `lines`)
export function prepare(raw, { asOf = null, N }) {
  return new Function('asOf', 'N', `${snapshotSrc}${prepareSrc}; return prepare;`)(asOf, N)(raw);
}

// visible(lines, sel, view) -> filtered lines; sel = { l: Set of classes, s: Set of sides, ratio }
export const visible = new Function('lines', 'sel', 'view', `return ${visibleExpr}`);

// decodeRows(rows, { bars, tick }) -> raw lines { s, d, t, m, e, b, p } from the compact file rows
export function decodeRows(rows, { bars, tick }) {
  return rows.map(new Function('TICK', 'bars', `return ${rowSrc};`)(tick, bars));
}

// decodeFile(text) -> { [tol]: { n, l: rows } } from a lines_<S>_<dev>.txt file (base64 of gzipped JSON)
export async function decodeFile(text) {
  const bin = Uint8Array.from(atob(text.trim()), c => c.charCodeAt(0));
  return JSON.parse(await new Response(new Blob([bin]).stream().pipeThrough(new DecompressionStream('gzip'))).text());
}

// signalDays(set, { bars, tick, ratio }) -> Map(day -> [{ key, up, kind, cls, ticks }])
export function signalDays(set, { bars, tick, ratio }) {
  return new Function('bars', 'N', 'TICK', 'sel', 'set', `${signalBody}; return byDay;`)(bars, bars.length, tick, { ratio }, set);
}

// pickSignal(byDay, rng) -> chosen day, using the page's own selection expression with an injected random source
export function pickSignal(byDay, rng) {
  const days = [...byDay.keys()];
  if (!days.length) return null;
  return new Function('days', 'Math', `${pickSrc}; return day;`)(days, { floor: Math.floor, random: rng });
}

// price at bar j of a prepared line (the page keeps it as a closure)
export const priceAt = (line, j) => line.price(j);
