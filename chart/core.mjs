// Chart core: pure functions shared by the page and the node tests (no DOM).
// Phase 1: file formats, adjustment factor / nominal prices, contract data.

const b64ToBytes = s => Uint8Array.from(atob(s.trim()), c => c.charCodeAt(0));
const bytesToB64 = bytes => { let s = ''; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000)); return btoa(s); };
const gunzip = async bytes => new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).text();
const gzip = async text => new Uint8Array(await new Response(new Blob([text]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer());

// old format: base64 of gzipped JSON with all tolerances { tol: { n, l } }
export async function decodeFile(text) {
  return JSON.parse(await gunzip(b64ToBytes(text)));
}

// v2 format: line 1 = JSON header { v: 2, tols, n }, then one base64(gzip(JSON { n, l })) line per tolerance in
// header order. Only the requested line is inflated and parsed.
export async function encodeTolerances(sets) {
  const tols = Object.keys(sets);
  const header = { v: 2, tols: tols.map(Number), n: Object.fromEntries(tols.map(t => [t, sets[t].n])) };
  const body = await Promise.all(tols.map(async t => bytesToB64(await gzip(JSON.stringify(sets[t])))));
  return [JSON.stringify(header), ...body].join('\n') + '\n';
}

export function readHeader(text) {
  const nl = text.indexOf('\n');
  return JSON.parse(nl < 0 ? text : text.slice(0, nl));
}

export async function decodeTolerance(text, tol) {
  const lines = text.split('\n');
  const k = JSON.parse(lines[0]).tols.map(String).indexOf(String(tol));
  return k < 0 ? null : JSON.parse(await gunzip(b64ToBytes(lines[k + 1])));
}

// rolls: [[first date, from, to, factor], ...]; the factor of the segment a bar belongs to.
// adjusted = nominal × factor for the contract the series held that day.
export function factorAt(rolls, bars, i) {
  const d = bars[i].d;
  let lo = 0, hi = rolls.length - 1;
  while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (rolls[mid][0] <= d) lo = mid; else hi = mid - 1; }
  return rolls[lo][3];
}
export const nominal = (adjusted, factor) => adjusted / factor;

export function contractInfo(meta) {
  return { tick: meta.tick, tickValue: meta.tick_value, multiplier: meta.multiplier ?? meta.tick_value / meta.tick,
           small: meta.small ?? [], marginPct: meta.margin_pct ?? null };
}
