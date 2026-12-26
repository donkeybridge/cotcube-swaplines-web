// Shared helpers for the chart tests: implementation choice (IMPL=legacy|core), fixtures, seeded random numbers
// and small reference implementations written from the rules (not copied from any chart code).
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

export const here = dirname(fileURLToPath(import.meta.url));
export const IMPL = process.env.IMPL || 'legacy';
export const FULL = process.env.FULL === '1';
export const FULL_DIR = process.env.FULL_DIR || '/tmp/claude-1001/-usr-home-pope/82aa3145-f94c-4ed3-8163-1bf21bd192a0/scratchpad/v2';

export async function getImpl() {
  if (IMPL === 'legacy') return import('./adapters/legacy.mjs');
  if (IMPL === 'core') return import('./adapters/core.mjs');
  throw new Error(`unknown IMPL=${IMPL} (legacy|core)`);
}

// true when the chosen implementation offers a function; tests for missing parts are skipped with a reason
export const has = (impl, fn) => typeof impl[fn] === 'function';
export const skipUnless = (impl, ...fns) => {
  const miss = fns.filter(f => !has(impl, f));
  return miss.length ? `${impl.name}: ${miss.join(', ')} not available` : false;
};

export function loadFixture(sym) {
  const fx = JSON.parse(readFileSync(join(here, 'fixtures', `${sym}.json`), 'utf8'));
  fx.bars = fx.bars.map(([d, o, h, l, c]) => ({ d, o, h, l, c }));
  return fx;
}
export const fixtureText = name => readFileSync(join(here, 'fixtures', name), 'utf8');
export const goldenPath = name => join(here, 'golden', name);
export const loadGolden = name => existsSync(goldenPath(name)) ? JSON.parse(readFileSync(goldenPath(name), 'utf8')) : null;

// mulberry32: small seeded generator so random views and picks are reproducible
export function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// --- reference rules ---

export const touches = td => { const t = []; td.forEach((d, k) => t.push(k ? t[k - 1] + d : d)); return t; };
export const separatePoints = t => { let n = 0, last = -9; t.forEach(j => { if (j - last > 1) n++; last = j; }); return n; };
export const lengthClass = len => len > 1250 ? '5' : len > 250 ? '1' : len > 63 ? 'q' : 's';
export function minRatio(t) {
  const len = t[t.length - 1] - t[0];
  if (!len) return 0;
  const e = t[t.length - 1];
  const inner = t.filter(j => j - t[0] > 1 && e - j > 1);
  return Math.max(0, ...inner.map(j => Math.min(j - t[0], e - j))) / len;
}

// raw line from a compact row: anchor = high (upper) / low (lower) at the last touch
export function refDecodeRow([sd, td, mt, bd], bars, tick) {
  const t = touches(td), e = t[t.length - 1];
  return { s: sd[0], d: sd[1], t, m: mt * tick, e, b: bd == null ? null : e + bd, p: sd[0] === 'l' ? bars[e].l : bars[e].h };
}
export const refPrice = (l, j) => l.p - l.m * (l.e - j);

// state at day D: touches <= D, >= 3 separate points, >= 8 days, not broken before D (a break on D stays)
export function refSnapshot(l, D) {
  const t = l.t.filter(j => j <= D);
  if (!t.length) return null;
  const e = t[t.length - 1];
  if (separatePoints(t) < 3 || e - t[0] < 8 || (l.b != null && l.b < D)) return null;
  return { ...l, t, e, p: l.p - l.m * (l.e - e) };
}

// line end as drawn: break, else 30 days after the last touch (full history) or the last bar (as-of mode)
export const refEnd = (l, asOf, N) => l.b ?? (asOf === null ? Math.min(l.e + 30, N - 1) : N - 1);

// time-window filter as the chart applies it (length class, side, min_ratio, overlap with the view)
export function refVisible(raw, { asOf = null, N, sel, view }) {
  const out = [];
  for (const r of raw) {
    const l = asOf === null ? r : refSnapshot(r, asOf);
    if (!l) continue;
    const len = l.e - l.t[0], end = refEnd(l, asOf, N);
    if (!sel.l.has(lengthClass(len)) || !sel.s.has(l.s) || minRatio(l.t) < sel.ratio - 1e-9) continue;
    if (end >= view.a && l.t[0] <= view.b) out.push(l);
  }
  return out;
}

// does the drawn part of a line cross the price box [y0, y1] inside the view (end capped at lastBar)?
export function crossesBox(l, { asOf = null, N, view, y0, y1, lastBar }) {
  const end = Math.min(refEnd(l, asOf, N), lastBar), a = Math.max(l.t[0], view.a), b = Math.min(end, view.b);
  if (a > b) return false;
  const pa = refPrice(l, a), pb = refPrice(l, b);
  return Math.max(pa, pb) >= y0 && Math.min(pa, pb) <= y1;
}

// same key the chart uses to recognise a line again (pins): side, direction, first touch, slope
export const lineKey = l => `${l.s ?? l.side}${l.d ?? l.dir}${l.t[0]}${l.m}`;
