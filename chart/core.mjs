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

// ---------------------------------------------------------------------------------------------------------
// Phase 2: lines, as-of state, lines in view, signals, cache, settings

// compact file rows [side+dir, first touch + deltas, slope, break - last touch] -> raw lines { s, d, t, m, e, b, p, log }.
// lin: slope in ticks/day, anchor p = bar high (upper) / low (lower) at the last touch e.
// log: slope in ln units × 1e6 per day, anchor p = ln of that high / low; the line's price is e^(p - m·(e - j)).
const SLOPE_UNIT = { lin: tick => tick, log: () => 1e-6 };
// known: the day from which the line could be drawn. The finder lays every line exactly through its last touch, so its slope
// is known from that day on, not from the third touch; a perfectly flat line from the second touch at exactly its price.
// early = true leaves `known` out: the rule before 2026-12-30 (from the third touch), for accounts opened under it.
const knownDay = (t, m, touch) => { const e = t[t.length - 1]; if (m) return e; let n = 0; for (const j of t) if (touch(j) === touch(e) && ++n === 2) return j; return e; };
export function decodeRows(rows, { bars, tick, space = 'lin', early = false }) {
  const log = space === 'log', unit = SLOPE_UNIT[log ? 'log' : 'lin'](tick);
  return rows.map(([sd, td, m, bd]) => {
    const t = []; td.forEach((d, k) => t.push(k ? t[k - 1] + d : d));
    const e = t[t.length - 1], px = sd[0] === 'l' ? bars[e].l : bars[e].h;
    const l = { s: sd[0], d: sd[1], t, m: m * unit, e, b: bd == null ? null : e + bd, p: log ? Math.log(px) : px, log };
    if (!early) l.known = knownDay(t, m, j => sd[0] === 'l' ? bars[j].l : bars[j].h);
    return l;
  });
}

export const priceAt = (l, j) => l.log ? Math.exp(l.p - l.m * (l.e - j)) : l.p - l.m * (l.e - j);
const separate = (t, upto = t.length) => { let n = 0, last = -9; for (let k = 0; k < upto; k++) { if (t[k] - last > 1) n++; last = t[k]; } return n; };
const lengthClass = len => len > 1250 ? '5' : len > 250 ? '1' : len > 63 ? 'q' : 's';
function minRatio(t, upto = t.length) {
  const t0 = t[0], e = t[upto - 1], len = e - t0;
  if (!len) return 0;
  let best = 0;
  for (let k = 0; k < upto; k++) { const j = t[k]; if (j - t0 > 1 && e - j > 1) best = Math.max(best, Math.min(j - t0, e - j)); }
  return best / len;
}

// state of a line known at the close of day D: found by then (known), touches <= D, >= 3 separate points, >= 8 days between first and
// last known touch, not broken before D (a break on D itself is known at its close and stays)
export function snapshot(l, D, minLength = 8) {
  if (l.known > D) return null;
  let k = 0; while (k < l.t.length && l.t[k] <= D) k++;
  if (!k) return null;
  const t = k === l.t.length ? l.t : l.t.slice(0, k), e = t[k - 1];
  if (separate(t) < 3 || e - t[0] < minLength || (l.b != null && l.b < D)) return null;
  return { ...l, t, e, p: l.p - l.m * (l.e - e) };
}

// per raw line set: start, first day as a valid line (3rd separate point with >= 8 days), break, last touch;
// built once and kept as long as the raw array lives
const meta = new WeakMap();
function lineIndex(raw) {
  let ix = meta.get(raw);
  if (ix) return ix;
  const n = raw.length, start = new Int32Array(n), from = new Int32Array(n), brk = new Int32Array(n), last = new Int32Array(n);
  raw.forEach((l, i) => {
    start[i] = l.t[0]; last[i] = l.e; brk[i] = l.b == null ? -1 : l.b; from[i] = -1;
    let cnt = 0, prev = -9;
    for (const j of l.t) { if (j - prev > 1) cnt++; prev = j; if (cnt >= 3 && j - l.t[0] >= 8) { from[i] = Math.max(j, l.known ?? j); break; } }
  });
  ix = { start, from, brk, last };
  meta.set(raw, ix);
  return ix;
}

// lines to draw for a view: same result as snapshot + time-window filter over all lines, but cheap tests on
// typed arrays first; objects are only created for lines that survive. With a price box (y0, y1) lines whose
// drawn part lies completely above or below it are dropped (vertical culling).
// minLength: days between first and last (known) touch a line needs to count (default: the finder's own 8)
export function linesInView(raw, { asOf = null, N, sel, view, y0 = -Infinity, y1 = Infinity, lastBar = N - 1, minLength = null }) {
  const { start, from, brk, last } = lineIndex(raw), out = [];
  for (let i = 0; i < raw.length; i++) {
    if (start[i] > view.b) continue;
    if (asOf !== null && (from[i] < 0 || from[i] > asOf || (brk[i] >= 0 && brk[i] < asOf))) continue;
    const r = raw[i];
    if (!sel.s.has(r.s)) continue;
    const end = brk[i] >= 0 ? brk[i] : asOf === null ? Math.min(last[i] + 30, N - 1) : N - 1;
    if (end < view.a) continue;
    const a = Math.max(start[i], view.a), b = Math.min(Math.min(end, lastBar), view.b);
    if (a <= b) {
      const pa = priceAt(r, a), pb = priceAt(r, b);
      if (Math.max(pa, pb) < y0 || Math.min(pa, pb) > y1) continue;
    } else if (y0 !== -Infinity || y1 !== Infinity) continue;
    const l = asOf === null ? r : snapshot(r, asOf, minLength ?? 8);
    if (!l || (minLength != null && l.e - l.t[0] < minLength)) continue;
    if (!sel.l.has(lengthClass(l.e - l.t[0])) || minRatio(l.t) < sel.ratio - 1e-9) continue;
    out.push(l);
  }
  return out;
}

// touch clusters of a line: runs of adjacent days count as one point, [[first, last], ...]
export function touchClusters(t) {
  const c = [];
  for (const j of t) { const x = c[c.length - 1]; if (x && j - x[1] <= 1) x[1] = j; else c.push([j, j]); }
  return c;
}
// two lines touch the same points when they have as many clusters and each pair overlaps or lies side by side
export const sameClusters = (a, b) => a.length === b.length && a.every((x, k) => x[0] <= b[k][1] + 1 && b[k][0] <= x[1] + 1);

// fans: lines of the same side through the same separate touch points (as far as the lines know them) belong
// together. Returns [{ s, lines, lo, hi, key }] with lo / hi the members with the smallest / largest slope (the two
// edges; between them lies the fan's range of validity) and key = side + first and last touch of the lo edge.
// A line alone is a fan of one (lo === hi). Lines keep their order inside a fan.
export function groupFans(lines) {
  const n = lines.length, cl = lines.map(l => touchClusters(l.t)), parent = Int32Array.from({ length: n }, (_, i) => i);
  const find = i => { while (parent[i] !== i) i = parent[i] = parent[parent[i]]; return i; };
  const order = [...Array(n).keys()].sort((a, b) => lines[a].s < lines[b].s ? -1 : lines[a].s > lines[b].s ? 1 : lines[a].t[0] - lines[b].t[0]);
  for (let x = 0; x < n; x++) {
    const i = order[x];
    for (let y = x + 1; y < n; y++) {
      const j = order[y];
      if (lines[j].s !== lines[i].s || lines[j].t[0] > cl[i][0][1] + 1) break;
      if (sameClusters(cl[i], cl[j])) parent[find(j)] = find(i);
    }
  }
  const groups = new Map();
  for (let i = 0; i < n; i++) { const r = find(i); if (!groups.has(r)) groups.set(r, []); groups.get(r).push(lines[i]); }
  return [...groups.values()].map(ls => {
    let lo = ls[0], hi = ls[0];
    for (const l of ls) { if (l.m < lo.m) lo = l; if (l.m > hi.m) hi = l; }
    return { s: ls[0].s, lines: ls, lo, hi, key: `${ls[0].s}${lo.t[0]}-${lo.t[lo.t.length - 1]}` };
  });
}

// signal days: first day the price comes near a strong line (falling resistance / rising support, > 63 days,
// >= 3 separate points, min_ratio), near = within `near` × average daily range of the last 20 bars, without
// breaking it; days inside [from, to] (default 2010–2020). Map(day -> [{ key, up, kind, cls, ticks }])
export function signalDays(set, { bars, tick, ratio, near: nearShare = 0.5, from = '2010-01-01', to = '2020-12-31', space = 'lin', early = false }) {
  const N = bars.length;
  let a = bars.findIndex(b => b.d >= from), z = bars.findLastIndex(b => b.d <= to);
  if (a < 0 || z < a) { a = 0; z = N - 1; }
  const rng = new Float64Array(N); let sum = 0;
  bars.forEach((b, i) => { sum += b.h - b.l; if (i >= 20) sum -= bars[i - 20].h - bars[i - 20].l; rng[i] = sum / Math.min(i + 1, 20); });
  const byDay = new Map();
  const add = (day, x) => { if (!byDay.has(day)) byDay.set(day, []); byDay.get(day).push(x); };
  for (const [sd, td, mt, bd] of set.l) {
    if (sd !== 'uf' && sd !== 'lr') continue;
    const tt = []; td.forEach((d, k) => tt.push(k ? tt[k - 1] + d : d));
    const log = space === 'log', e = tt[tt.length - 1], b = bd == null ? null : e + bd, m = mt * (log ? 1e-6 : tick), up = sd === 'uf';
    const px = up ? bars[e].h : bars[e].l, p = log ? Math.log(px) : px, line = j => log ? Math.exp(p - m * (e - j)) : p - m * (e - j);
    const key = `${sd[0]}${sd[1]}${tt[0]}${m}`;
    const known = early ? 0 : knownDay(tt, mt, j => up ? bars[j].h : bars[j].l);
    let n = 0, last = -9, k = 0, isNearBefore = false, okK = -1, ok = false;
    for (let d = tt[0]; d <= Math.min(b ?? N - 1, z); d++) {
      while (k < tt.length && tt[k] <= d) { if (tt[k] - last > 1) n++; last = tt[k]; k++; }
      const lastT = tt[k - 1], len = lastT - tt[0];
      if (d < known || n < 3 || len <= 63) continue;
      if (okK !== k) { ok = minRatio(tt, k) >= ratio - 1e-9; okK = k; } // min_ratio only changes with a new touch
      if (!ok) continue;
      if (d === b) break; // the signal is a strong line near the price, not its break
      const dist = up ? line(d) - bars[d].h : bars[d].l - line(d);
      const isNear = dist >= 0 && dist <= rng[d] * nearShare;
      if (isNear && !isNearBefore && d >= a) add(d, { key, up, kind: 'Annäherung', cls: lengthClass(len), ticks: Math.round(dist / tick) });
      isNearBefore = isNear;
    }
  }
  return byDay;
}

// scissors: on day D a falling resistance (uf) lies above the bar and a rising support (lr) below it, both known
// and unbroken at D, at least minLength days long and with min_ratio, and the two lines meet within the next
// `horizon` days. The signal day is the first day a pair fulfils this. Map(day -> [{ up, down, apex }]) with the
// lines' keys and the days until they meet; days inside [from, to].
export function scissorDays(raw, { bars, ratio = 0, minLength = 20, horizon = 20, from = '2015-01-01', to = '2025-12-31' }) {
  const N = bars.length;
  let a = bars.findIndex(b => b.d >= from), z = bars.findLastIndex(b => b.d <= to);
  if (a < 0 || z < a) { a = 0; z = N - 1; }
  const keyOf = l => `${l.s}${l.d}${l.t[0]}${l.m}`;
  const cand = raw.filter(l => (l.s === 'u' && l.d === 'f') || (l.s === 'l' && l.d === 'r'));
  const out = new Map(), active = new Set();
  for (let d = a; d <= z; d++) {
    const ups = [], downs = [];
    for (const r of cand) {
      if (r.t[0] > d || (r.b != null && r.b <= d)) continue;
      const l = snapshot(r, d, minLength);
      if (!l || minRatio(l.t) < ratio - 1e-9) continue;
      const px = priceAt(l, d);
      if (l.s === 'u' ? px >= bars[d].h : px <= bars[d].l) (l.s === 'u' ? ups : downs).push(l);
    }
    const now = new Set();
    for (const u of ups) for (const w of downs) {
      // in the lines' own space both are straight: value(j) = c + m·j with c = p - m·e
      if (u.log !== w.log || Math.abs(u.m - w.m) < 1e-15) continue;
      const cu = u.p - u.m * u.e, cw = w.p - w.m * w.e, j = (cw - cu) / (u.m - w.m);
      if (!(j > d && j <= d + horizon)) continue;
      const k = keyOf(u) + '|' + keyOf(w);
      now.add(k);
      if (!active.has(k)) { if (!out.has(d)) out.set(d, []); out.get(d).push({ up: keyOf(u), down: keyOf(w), apex: Math.ceil(j - d) }); }
    }
    active.clear(); now.forEach(k => active.add(k));
  }
  return out;
}

export function pickSignal(byDay, rng) {
  const days = [...byDay.keys()];
  return days.length ? days[Math.floor(rng() * days.length)] : null;
}

// LRU cache of loaded datasets with a fixed upper limit; parallel requests share one load, failures are not kept
export function createCache({ limit, load }) {
  const map = new Map();
  return {
    get(key) {
      if (map.has(key)) { const v = map.get(key); map.delete(key); map.set(key, v); return v; }
      const p = Promise.resolve().then(() => load(key));
      map.set(key, p);
      p.catch(() => { if (map.get(key) === p) map.delete(key); });
      while (map.size > limit) map.delete(map.keys().next().value);
      return p;
    },
    has: key => map.has(key),
    delete: key => map.delete(key),
    get size() { return map.size; },
    keys: () => [...map.keys()],
  };
}

// settings: one JSON entry in localStorage; unknown keys dropped, wrong types fall back to the default per key
const SETTINGS_KEY = 'swaplines.settings';
export function loadSettings(storage, defaults) {
  let saved = {};
  try { saved = JSON.parse(storage?.getItem(SETTINGS_KEY) ?? '{}') ?? {}; } catch { saved = {}; }
  if (typeof saved !== 'object' || Array.isArray(saved)) saved = {};
  const out = {};
  for (const [k, v] of Object.entries(defaults)) {
    const s = saved[k];
    out[k] = s !== undefined && typeof s === typeof v && Array.isArray(s) === Array.isArray(v) ? s : v;
  }
  return out;
}
export function saveSettings(storage, settings) {
  try { storage?.setItem(SETTINGS_KEY, JSON.stringify(settings)); return true; } catch { return false; }
}

// ---------------------------------------------------------------------------------------------------------
// Phase 3: display helpers (display only — all calculations stay on daily bars)

// display candles: 'day' | 'week' (Monday-based) | 'month'; each knows its daily bars i0..i1
const mondayOf = d => { const t = new Date(d + 'T12:00:00Z'); t.setUTCDate(t.getUTCDate() - ((t.getUTCDay() + 6) % 7)); return t.toISOString().slice(0, 10); };
export function aggregateBars(bars, unit) {
  if (unit === 'day') return bars.map((b, i) => ({ d: b.d, o: b.o, h: b.h, l: b.l, c: b.c, i0: i, i1: i }));
  const keyOf = unit === 'week' ? b => mondayOf(b.d) : b => b.d.slice(0, 7);
  const out = [];
  let cur = null, key = null;
  bars.forEach((b, i) => {
    const k = keyOf(b);
    if (k !== key) { cur = { d: b.d, o: b.o, h: b.h, l: b.l, c: b.c, i0: i, i1: i }; out.push(cur); key = k; return; }
    cur.h = Math.max(cur.h, b.h); cur.l = Math.min(cur.l, b.l); cur.c = b.c; cur.i1 = i;
  });
  return out;
}

// detail level by visible span in trading days; lod = { week, month } thresholds
export function detailLevel(span, lod) {
  if (span > lod.month) return { unit: 'month', locked: ['s', 'q'] };
  if (span > lod.week) return { unit: 'week', locked: ['s'] };
  return { unit: 'day', locked: [] };
}
export const effectiveLengths = (sel, level) => new Set([...sel].filter(c => !level.locked.includes(c)));

// market dropdown: optional "Favoriten" group on top (only with at least one known favourite), then the
// categories alphabetically; markets sorted by name and kept in their category as well
export function groupMarkets(markets, favorites) {
  const byName = (a, b) => a.name.localeCompare(b.name, 'de');
  const cats = new Map();
  markets.forEach(m => { if (!cats.has(m.cat)) cats.set(m.cat, []); cats.get(m.cat).push(m); });
  const groups = [...cats.keys()].sort((a, b) => a.localeCompare(b, 'de')).map(label => ({ label, markets: cats.get(label).sort(byName) }));
  const fav = markets.filter(m => favorites.includes(m.sym)).sort(byName);
  return fav.length ? [{ label: 'Favoriten', markets: fav }, ...groups] : groups;
}
export const toggleFavorite = (favorites, sym) => favorites.includes(sym) ? favorites.filter(s => s !== sym) : [...favorites, sym];

// step the as-of day along the displayed candles: 'day' = ±1 bar; 'week' / 'month' = to the last bar of the
// current candle (when inside it, going forward) or of the next / previous candle
export function stepAsOf(bars, asOf, dir, unit) {
  if (unit === 'day') return Math.max(0, Math.min(bars.length - 1, asOf + dir));
  const c = aggregateBars(bars, unit);
  const k = c.findIndex(x => x.i0 <= asOf && asOf <= x.i1);
  if (dir > 0) return asOf < c[k].i1 ? c[k].i1 : (c[k + 1] ?? c[k]).i1;
  return k > 0 ? c[k - 1].i1 : asOf;
}

// lines that changed with a step from day `from` to day `to`: valid at `to` and either not valid at `from`, or —
// stepping forward — touched or broken in (from, to]. Returned as their state at `to`.
export function changedLines(raw, from, to) {
  if (from === to) return [];
  const ix = lineIndex(raw), out = [];
  const valid = (i, D) => ix.from[i] >= 0 && ix.from[i] <= D && !(ix.brk[i] >= 0 && ix.brk[i] < D);
  for (let i = 0; i < raw.length; i++) {
    if (!valid(i, to)) continue;
    const l = raw[i];
    const moved = to > from && (l.t.some(j => j > from && j <= to) || (l.b != null && l.b > from && l.b <= to));
    if (!valid(i, from) || moved) out.push(snapshot(l, to));
  }
  return out;
}

// days on which several kinds of signals point the same way within the last `window` candles. kinds: { name: Map(day →
// [1 | -1, …]) }, each kind counts once per direction. Result: Map(day → { dir, kinds: [names] }) for days with at
// least `min` kinds that end in a signal of that day itself, the stronger direction only (a tie is no signal).
export function denseDays(kinds, { from, to, window = 5, min = 3 }) {
  const out = new Map(), names = Object.keys(kinds);
  for (let d = from; d <= to; d++) {
    const has = { 1: [], [-1]: [] };
    let today = { 1: false, [-1]: false };
    for (const n of names) for (const g of [1, -1]) for (let j = d; j > d - window; j--) if (kinds[n].get(j)?.includes(g)) { has[g].push(n); if (j === d) today[g] = true; break; }
    const g = has[1].length > has[-1].length ? 1 : has[1].length < has[-1].length ? -1 : 0;
    if (g && today[g] && has[g].length >= min) out.set(d, { dir: g, kinds: has[g] });
  }
  return out;
}
