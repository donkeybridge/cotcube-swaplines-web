// Chart page: UI on top of core.mjs. Data per market and tolerance is fetched lazily (v2 files, inflated in a
// worker), kept in LRU caches with a fixed size, and only lines that cross the visible box are prepared and drawn.
import {
  decodeTolerance, decodeRows, linesInView, signalDays, pickSignal, denseDays, createCache, loadSettings, saveSettings,
  aggregateBars, detailLevel, scissorDays, snapshot, effectiveLengths, groupMarkets, toggleFavorite, priceAt, stepAsOf as stepTarget, changedLines,
} from './core.mjs';
import { figureLayer, drawFigures, figText, biasWord, figChips, drawUpgraded, upText, beforeBreaks, cleanFigs, FIG_DEFAULT } from './figures.mjs';
import { eventLayer, drawEvents, drawStorm, stormDays, STORM, eventHtml, evChips, whenText, cleanLevel, esc } from './events.mjs';
import { openPlay, cleanPlay, MODES, PLAY_DEFAULT } from './play.mjs';
import { applyBreaks, rulesFor, ruleSpec, ruleText, BREAK_DEFAULT } from './uat/core/rules.mjs';

const DEFAULTS = {
  market: 'GC', tol: 5, dev: '0.5-2', space: 'log', level: 1, lengths: ['q'], sides: ['u', 'l'], ratio: 0.15, cot: 26,
  randomView: [320, 80], signalView: [60, 20], near: 0.5, retention: 3, prefetch: true,
  favorites: [], lod: { week: 250, month: 1250 }, counterGrey: true, brk: BREAK_DEFAULT, figs: FIG_DEFAULT, tipBox: true, events: 3, play: PLAY_DEFAULT,
};
const storage = (() => { try { return window.localStorage; } catch { return null; } })();
const settings = loadSettings(storage, DEFAULTS);
try { settings.brk = ruleSpec('break', settings.brk); } catch { settings.brk = BREAK_DEFAULT; } // e.g. a rule that no longer exists
settings.figs = cleanFigs(settings.figs); settings.events = cleanLevel(settings.events); settings.play = cleanPlay(settings.play);
const persist = () => saveSettings(storage, settings);

// tolerance: three steps per market and price space (market file "tol": lin in ticks, log in percent); lines are
// computed for deviation −0.5/+2 only, the other deviation buttons stay greyed out
const DEV = '0.5-2';
// range for the random date and the random signal date (same as the UAT start days)
const RANGE = { from: '2015-01-01', to: '2025-12-31' };
// a line counts from 20 trading days between its first and last known touch (about one month)
const MIN_LEN = 20;
const SPACE_TXT = { log: 'logarithmisch', lin: 'linear' };
const DEV_TXT = { '0': 'keine Deviation', '0.5-2': 'Deviation −0,5 bis +2 Tage (Richtung heute / Vergangenheit, nur für Berührungen)',
  '1-4': 'Deviation −1 bis +4 Tage (Richtung heute / Vergangenheit, nur für Berührungen)' };

let MK = null, bars = [], N = 0, TICK = 0.1, DEC = 2, rolls = [];
let curSym = settings.market, curSpace = settings.space === 'lin' ? 'lin' : 'log', curLevel = Math.max(0, Math.min(2, settings.level | 0));
const curDev = DEV;
const tolsOf = (space = curSpace) => MK?.tol?.[space] ?? [];
const curTolOf = () => tolsOf()[curLevel];
const tolText = (t = curTolOf()) => t == null ? '–' : curSpace === 'log' ? `${num(t, 3)} %` : `${t} Ticks = ${num(t * TICK)}`;
let curSet = null, curRaw = [], figures = null, evAll = null, events = null; // figures, events: chart figures and scheduled releases of the current market
const figOpt = () => ({ ratio: sel.ratio, near: settings.near, last: lastBar() });
let asOf = null, showFuture = false, pinMode = false;
const pinned = new Set(), pendingPins = new Set();
let hover = null, activeRow = null, mouse = null, lastVis = [], byKey = new Map();
let signalInfo = null, marketList = [];
// lines that changed with the last ± step (new, touched, broken); shown highlighted until the next click
let fresh = new Set();
const lineKeyOf = l => `${l.s}${l.d}${l.t[0]}${l.m}`;
const sel = { l: new Set(settings.lengths), s: new Set(settings.sides), ratio: settings.ratio };
let view = { a: 0, b: 0 };
let yOff = 0; // vertical shift of the price window, in visible price ranges (dragging up shows higher prices)

const num = (v, d = DEC) => v.toLocaleString('de-DE', { minimumFractionDigits: d, maximumFractionDigits: d });
const fmt = d => { const [y, m, t] = d.split('-'); return `${t}.${m}.${y}`; };
const sideName = s => s === 'u' ? 'Angebot (Hochs)' : 'Nachfrage (Tiefs)';
const dirName = d => d === 'r' ? 'steigend' : 'fallend';
const css = n => getComputedStyle(document.documentElement).getPropertyValue(n).trim();
const $ = id => document.getElementById(id);
const lastBar = () => asOf === null || showFuture ? N - 1 : asOf;
const contractAt = i => { let c = null; for (const r of rolls) { if (r[0] > i) break; c = r[2]; } return c; };

// ---- data loading: worker for the v2 files, LRU caches for markets and tolerance sets -----------------------
let worker = null, reqId = 0;
const pending = new Map();
try {
  worker = new Worker(new URL('./worker.mjs', import.meta.url), { type: 'module' });
  worker.onmessage = ({ data }) => { const p = pending.get(data.id); if (!p) return; pending.delete(data.id); data.error ? p.reject(new Error(data.error)) : p.resolve(data.set); };
  worker.onerror = () => { worker = null; pending.forEach(p => p.reject(new Error('worker'))); pending.clear(); };
} catch { worker = null; }
async function fetchSet(url, tol) {
  if (worker) return new Promise((resolve, reject) => { const id = ++reqId; pending.set(id, { resolve, reject }); worker.postMessage({ id, url, tol }); });
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return decodeTolerance(await res.text(), tol);
}
const fetchJSON = async url => { const r = await fetch(url); if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json(); };
let marketCache, setCache;
function makeCaches() {
  marketCache = createCache({ limit: Math.max(1, settings.retention), load: sym => fetchJSON(`market_${sym}.json`) });
  setCache = createCache({ limit: Math.max(3, settings.retention * 3), load: key => {
    // the file holds the first wick beyond the line; the break rule decides from there on (rules.mjs)
    const [sym, space, tol, rule] = key.split('|');
    return Promise.all([fetchSet(`v3/lines_${sym}_${space}.txt`, tol), marketCache.get(sym)]).then(([set, mk]) => ({
      set: set && applyBreaks(set, JSON.parse(rule), { bars: mk.bars.map(([d, o, h, l, c]) => ({ d, o, h, l, c })), tick: mk.tick, space, tol: +tol }), raw: null, space }));
  } });
}
makeCaches();
const setKey = (sym = curSym, space = curSpace, tol = curTolOf()) => `${sym}|${space}|${tol}|${JSON.stringify(settings.brk)}`;

// ---- canvas -------------------------------------------------------------------------------------------------
const cv = $('cv'), ctx = cv.getContext('2d'), tip = $('tip');
const M = { l: 58, r: 12, t: 12, b: 26 };
let W = 0, H = 0, dpr = 1;
function resize() {
  dpr = window.devicePixelRatio || 1;
  W = cv.clientWidth; H = cv.clientHeight;
  cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr);
  draw();
}
// marked lines as objects, cached per line set and set of marks
let pinMemo = { raw: null, key: '', lines: [] };
function pinnedLines() {
  const key = [...pinned].join(',');
  if (pinMemo.raw !== curRaw || pinMemo.key !== key) pinMemo = { raw: curRaw, key, lines: key ? curRaw.filter(l => pinned.has(lineKeyOf(l))) : [] };
  return pinMemo.lines;
}
function scales() {
  let lo = Infinity, hi = -Infinity;
  for (let i = Math.max(0, Math.floor(view.a)); i <= Math.min(lastBar(), Math.ceil(view.b)); i++) { lo = Math.min(lo, bars[i].l); hi = Math.max(hi, bars[i].h); }
  if (!isFinite(lo)) { lo = bars[lastBar()].l; hi = bars[lastBar()].h; }
  // in the as-of mode, marked lines stay in the picture (e.g. both lines of a scissors)
  // (only lines known and unbroken on that day: a marked line of another date may not exist yet or be long broken)
  if (asOf !== null) for (const r of pinnedLines()) { const l = snapshot(r, asOf, MIN_LEN); if (!l) continue; const p = priceAt(l, asOf); lo = Math.min(lo, p); hi = Math.max(hi, p); }
  const pad = (hi - lo) * 0.06 || 1;
  const sh = (hi - lo + 2 * pad) * yOff, y0 = lo - pad + sh, y1 = hi + pad + sh, span = view.b - view.a + 1;
  return {
    x: i => M.l + (i - view.a + 0.5) * (W - M.l - M.r) / span,
    y: p => M.t + (y1 - p) / (y1 - y0) * (H - M.t - M.b),
    inv: px => view.a + (px - M.l) / ((W - M.l - M.r) / span) - 0.5,
    y0, y1, span,
  };
}
function niceStep(range, target) {
  const raw = range / target, p = Math.pow(10, Math.floor(Math.log10(raw)));
  return [1, 2, 2.5, 5, 10].map(k => k * p).find(s => s >= raw);
}

// display candles per detail level, cached per market / unit / last shown bar
let aggKey = '', agg = [];
function displayCandles(unit) {
  const key = `${curSym}|${unit}|${lastBar()}`;
  if (key !== aggKey) { agg = aggregateBars(bars.slice(0, lastBar() + 1), unit); aggKey = key; }
  return agg;
}
// lock length chips the zoom level does not allow; the own choice stays and comes back when zooming in
let lockedNow = '';
function applyLocks(level) {
  const key = level.locked.join(',');
  if (key === lockedNow) return;
  lockedNow = key;
  document.querySelectorAll('[data-l]').forEach(b => {
    const locked = level.locked.includes(b.dataset.l);
    b.disabled = locked;
    b.title = locked ? `ausgeblendet ab einem Ausschnitt von ${b.dataset.l === 's' ? settings.lod.week : settings.lod.month} Tagen` : '';
  });
}
// a visible line with what drawing, table and tooltip need
function prep(l) {
  const len = l.e - l.t[0];
  let pts = 0, last = -9; l.t.forEach(j => { if (j - last > 1) pts++; last = j; });
  const inner = l.t.filter(j => j - l.t[0] > 1 && l.e - j > 1);
  const ratio = len ? Math.max(0, ...inner.map(j => Math.min(j - l.t[0], l.e - j))) / len : 0;
  return { key: `${l.s}${l.d}${l.t[0]}${l.m}`, side: l.s, dir: l.d, t: l.t, pts, len, start: l.t[0], det: l.e, brk: l.b, m: l.m, ratio,
           end: l.b ?? (asOf === null ? Math.min(l.e + 30, N - 1) : N - 1), cls: len > 1250 ? '5' : len > 250 ? '1' : len > 63 ? 'q' : 's',
           price: j => priceAt(l, j), log: l.log };
}
// path of a line from bar j0 to j1: straight for linear lines, short segments for log lines (curves on the price axis)
function linePath(S, l, j0, j1) {
  ctx.beginPath(); ctx.moveTo(S.x(j0), S.y(l.price(j0)));
  const n = l.log ? Math.max(1, Math.ceil(Math.abs(S.x(j1) - S.x(j0)) / 6)) : 1;
  for (let k = 1; k <= n; k++) { const j = j0 + (j1 - j0) * k / n; ctx.lineTo(S.x(j), S.y(l.price(j))); }
  ctx.stroke();
}

function draw() {
  if (!W || !N) return;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, W, H);
  const S = scales(), level = detailLevel(S.span, settings.lod);
  applyLocks(level);
  const cInk3 = css('--ink-3'), cGrid = css('--grid'), cCandle = css('--candle'), cSurf = css('--surface');
  const cSide = { u: css('--supply'), l: css('--demand') }, cCounter = css('--ink-3');
  ctx.font = '11px ' + css('--mono');
  ctx.fillStyle = cInk3; ctx.strokeStyle = cGrid; ctx.lineWidth = 1;
  const step = niceStep(S.y1 - S.y0, 6);
  ctx.textAlign = 'right';
  for (let p = Math.ceil(S.y0 / step) * step; p <= S.y1; p += step) {
    const y = Math.round(S.y(p)) + 0.5;
    ctx.beginPath(); ctx.moveTo(M.l, y); ctx.lineTo(W - M.r, y); ctx.stroke();
    ctx.fillText(p.toLocaleString('de-DE', { maximumFractionDigits: 6 }), M.l - 8, y + 4);
  }
  ctx.textAlign = 'center';
  const months = S.span > 2500 ? 24 : S.span > 1000 ? 12 : S.span > 300 ? 3 : 1;
  let lastLabel = -1e9;
  for (let i = Math.max(1, Math.ceil(view.a)); i <= Math.min(N - 1, view.b); i++) {
    const m0 = +bars[i - 1].d.slice(5, 7), m1 = +bars[i].d.slice(5, 7);
    if (m0 === m1) continue;
    const y = +bars[i].d.slice(0, 4), mi = y * 12 + m1 - 1;
    if (mi % months) continue;
    const x = S.x(i);
    if (x - lastLabel < 46) continue;
    lastLabel = x;
    ctx.fillText(m1 === 1 ? String(y) : ['Jan', 'Feb', 'Mär', 'Apr', 'Mai', 'Jun', 'Jul', 'Aug', 'Sep', 'Okt', 'Nov', 'Dez'][m1 - 1], x, H - 8);
  }

  ctx.save();
  ctx.beginPath(); ctx.rect(M.l, M.t, W - M.l - M.r, H - M.t - M.b); ctx.clip();
  const pxPerBar = (W - M.l - M.r) / S.span;
  ctx.strokeStyle = cCandle; ctx.fillStyle = cCandle;
  const candle = (x, cw, o, h, l, c) => {
    ctx.beginPath(); ctx.moveTo(x, S.y(h)); ctx.lineTo(x, S.y(l)); ctx.stroke();
    const top = S.y(Math.max(o, c)), hgt = Math.max(1, Math.abs(S.y(o) - S.y(c)));
    if (c >= o) { ctx.fillStyle = cSurf; ctx.fillRect(x - cw / 2, top, cw, hgt); ctx.strokeRect(x - cw / 2, top, cw, hgt); }
    else { ctx.fillStyle = cCandle; ctx.fillRect(x - cw / 2, top, cw, hgt); }
  };
  if (level.unit === 'day') {
    if (pxPerBar < 3) {
      const cols = new Map();
      for (let i = Math.max(0, Math.floor(view.a)); i <= Math.min(lastBar(), Math.ceil(view.b)); i++) {
        const c = Math.round(S.x(i)), b = bars[i], v = cols.get(c);
        cols.set(c, v ? [Math.max(v[0], b.h), Math.min(v[1], b.l)] : [b.h, b.l]);
      }
      ctx.beginPath();
      cols.forEach(([h, l], c) => { ctx.moveTo(c + 0.5, S.y(h)); ctx.lineTo(c + 0.5, S.y(l) + 0.5); });
      ctx.stroke();
    } else {
      const cw = Math.max(1, pxPerBar * 0.6);
      for (let i = Math.max(0, Math.floor(view.a)); i <= Math.min(lastBar(), Math.ceil(view.b)); i++) {
        const b = bars[i]; candle(Math.round(S.x(i)) + 0.5, cw, b.o, b.h, b.l, b.c);
      }
    }
  } else {
    for (const k of displayCandles(level.unit)) {
      if (k.i1 < view.a || k.i0 > view.b) continue;
      const x0 = S.x(k.i0), x1 = S.x(k.i1);
      candle(Math.round((x0 + x1) / 2) + 0.5, Math.max(1, (x1 - x0 + pxPerBar) * 0.6), k.o, k.h, k.l, k.c);
    }
  }

  ctx.font = '10px ' + css('--mono'); ctx.textAlign = 'left';
  // roll markers only when zoomed in far enough (about 3 years or less), otherwise they turn into a grid
  if (S.span <= 800) rolls.forEach(([i, from, to]) => {
    if (from === null || i < view.a || i > view.b || i > lastBar()) return;
    const x = Math.round(S.x(i) - pxPerBar / 2) + 0.5;
    ctx.strokeStyle = cInk3; ctx.globalAlpha = 0.55; ctx.setLineDash([1, 3]); ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(x, M.t); ctx.lineTo(x, H - M.b); ctx.stroke(); ctx.setLineDash([]);
    if (pxPerBar > 0.6) { ctx.fillStyle = cInk3; ctx.globalAlpha = 0.9; ctx.fillText(to.slice(2), x + 3, M.t + 10); }
    ctx.globalAlpha = 1;
  });
  ctx.font = '11px ' + css('--mono');
  if (asOf !== null && asOf <= view.b) {
    const x = S.x(asOf) + pxPerBar / 2;
    ctx.fillStyle = cInk3; ctx.globalAlpha = 0.08; ctx.fillRect(x, M.t, W - M.r - x, H - M.t - M.b); ctx.globalAlpha = 1;
    ctx.strokeStyle = cInk3; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.moveTo(x, M.t); ctx.lineTo(x, H - M.b); ctx.stroke();
  }

  const lb = lastBar();
  const vis = linesInView(curRaw, { asOf, N, sel: { l: effectiveLengths(sel.l, level), s: sel.s, ratio: sel.ratio }, view, y0: S.y0, y1: S.y1, lastBar: lb, minLength: MIN_LEN }).map(prep);
  lastVis = vis; byKey = new Map(vis.map(l => [l.key, l]));
  const focus = hover ?? activeRow;
  const dim = focus !== null || pinned.size > 0;
  const drawLine = (l, strong, isFresh = false) => {
    // counter lines (rising resistance, falling support) greyed out on request; only uf and lr give signals
    const counter = settings.counterGrey && (l.side === 'u' ? l.dir === 'r' : l.dir === 'f');
    const c = counter && !strong ? cCounter : cSide[l.side], end = Math.min(l.end, lb);
    if (isFresh) { // halo under the line
      ctx.globalAlpha = 0.35; ctx.strokeStyle = css('--fresh'); ctx.lineWidth = 9; ctx.setLineDash([]); ctx.lineCap = 'round';
      linePath(S, l, l.start, end); ctx.lineCap = 'butt';
    }
    ctx.globalAlpha = (!dim ? (l.cls === '5' ? 0.9 : 0.7) : strong ? 1 : 0.12) * (counter && !strong ? 0.45 : 1);
    ctx.strokeStyle = c; ctx.lineWidth = strong ? 3 : l.cls === '5' ? 2 : 1.5; ctx.setLineDash([]);
    linePath(S, l, l.start, l.det);
    ctx.setLineDash([4, 4]); ctx.lineWidth = strong ? 2 : 1.25;
    linePath(S, l, l.det, end);
    ctx.setLineDash([]);
    if (strong || pxPerBar > 1.5) {
      ctx.fillStyle = c; ctx.strokeStyle = cSurf; ctx.lineWidth = 2;
      l.t.forEach(j => { ctx.beginPath(); ctx.arc(S.x(j), S.y(l.price(j)), strong ? 5 : 3.5, 0, 7); ctx.fill(); ctx.stroke(); });
    }
    if (l.brk != null && l.brk <= lb) {
      const x = S.x(l.brk), y = S.y(l.price(l.brk)), s = strong ? 6 : 4;
      ctx.strokeStyle = css('--ink'); ctx.lineWidth = 2;
      ctx.beginPath(); ctx.moveTo(x - s, y - s); ctx.lineTo(x + s, y + s); ctx.moveTo(x + s, y - s); ctx.lineTo(x - s, y + s); ctx.stroke();
    }
  };
  vis.forEach(l => { if (l.key !== focus && !pinned.has(l.key) && !fresh.has(l.key)) drawLine(l, false); });
  vis.forEach(l => { if (l.key !== focus && (pinned.has(l.key) || fresh.has(l.key))) drawLine(l, true, fresh.has(l.key)); });
  const f = focus !== null && byKey.get(focus);
  if (f) drawLine(f, true);
  ctx.globalAlpha = 1;
  const sz = Math.max(4, Math.min(7, pxPerBar * 1.2));
  cot.forEach(c => {
    if (c.pub < view.a - 1 || c.rep > view.b + 1 || c.pub > lb) return;
    const bull = c.n > 0, col = css(bull ? '--bull' : '--bear');
    const y = bull ? S.y(Math.min(bars[c.rep].l, bars[c.pub].l)) + sz + 4 : S.y(Math.max(bars[c.rep].h, bars[c.pub].h)) - sz - 4;
    const x0 = S.x(c.rep), x1 = S.x(c.pub);
    ctx.strokeStyle = col; ctx.lineWidth = 1; ctx.setLineDash([1, 2]);
    ctx.beginPath(); ctx.moveTo(x0, y); ctx.lineTo(x1, y); ctx.stroke(); ctx.setLineDash([]);
    ctx.fillStyle = col; ctx.beginPath();
    if (bull) { ctx.moveTo(x1, y - sz); ctx.lineTo(x1 - sz, y + sz * 0.7); ctx.lineTo(x1 + sz, y + sz * 0.7); }
    else { ctx.moveTo(x1, y + sz); ctx.lineTo(x1 - sz, y - sz * 0.7); ctx.lineTo(x1 + sz, y - sz * 0.7); }
    ctx.closePath(); ctx.fill();
  });
  if (figures && level.unit !== 'month') { // weekly candles: only the larger figures
    figures.setLines(curRaw, figOpt());
    const taken = new Set(cot.map(c => `${c.pub}${c.n > 0 ? 'long' : 'short'}`));
    drawFigures(ctx, figures, bars, { a: Math.ceil(view.a), b: Math.min(lb, Math.floor(view.b)), X: S.x, Y: S.y, xw: pxPerBar, f: level.unit === 'day' ? settings.figs : { ...settings.figs, groups: settings.figs.groups.filter(g => g === '123' || g === 'figuren') }, opt: figOpt(), col: css, font: css('--mono'),
      focus: mouse?.i ?? null, skip: (i, dir) => taken.has(`${i}${dir}`) ? 2 * sz + 2 : 0 });
  }
  if (figures && settings.figs.up) { // at any zoom
    figures.setLines(curRaw, figOpt());
    drawUpgraded(ctx, figures.upgraded(lb, figOpt()), { a: view.a, b: view.b, i: lb, X: S.x, Y: S.y, col: css, font: css('--mono'), num });
  }
  if (events && level.unit === 'day') drawStorm(ctx, events, bars, { a: Math.ceil(view.a), b: Math.min(lb, Math.floor(view.b)), X: S.x, Y: S.y, min: settings.events, col: css, font: css('--mono') });
  if (events && level.unit === 'day') drawEvents(ctx, events, { a: view.a, b: view.b, last: lb, X: S.x, xw: pxPerBar, bottom: H - M.b, min: settings.events, col: css, font: css('--mono'), focus: mouse?.i ?? null });
  if (mouse) {
    ctx.strokeStyle = cInk3; ctx.setLineDash([2, 3]); ctx.lineWidth = 1;
    const x = Math.round(S.x(mouse.i)) + 0.5;
    ctx.beginPath(); ctx.moveTo(x, M.t); ctx.lineTo(x, H - M.b); ctx.stroke(); ctx.setLineDash([]);
  }
  ctx.restore();

  $('range').innerHTML = `Ausschnitt <b>${fmt(bars[Math.max(0, Math.ceil(view.a))].d)} – ${fmt(bars[Math.min(N - 1, Math.floor(view.b))].d)}</b>` +
    (level.unit !== 'day' ? ` · ${level.unit === 'week' ? 'Wochenkerzen' : 'Monatskerzen'}` : '');
  const nFresh = vis.filter(l => fresh.has(l.key)).length;
  $('count').innerHTML = `<b>${vis.length.toLocaleString('de-DE')}</b> Linien sichtbar` + (nFresh ? ` · <b>${nFresh}</b> neu bzw. geändert` : '');
  table(vis);
}

let tableKey = '';
function table(vis) {
  const top = [...vis].sort((a, b) => b.len - a.len).slice(0, 15);
  const key = top.map(l => l.key).join(',');
  if (key === tableKey) { highlightRows(); return; }
  tableKey = key;
  const tb = $('rows');
  tb.innerHTML = '';
  top.forEach(l => {
    const tr = document.createElement('tr');
    tr.dataset.key = l.key; tr.tabIndex = 0;
    tr.innerHTML = `<td><span class="dot" style="background:var(${l.side === 'u' ? '--supply' : '--demand'})"></span>${sideName(l.side)}</td>` +
      `<td>${dirName(l.dir)}</td><td>${fmt(bars[l.start].d)}</td><td>${fmt(bars[l.det].d)}</td><td>${l.brk != null && l.brk <= lastBar() ? fmt(bars[l.brk].d) : '–'}</td>` +
      `<td class="num">${l.len.toLocaleString('de-DE')}</td><td class="num">${l.pts}</td><td class="num">${l.m > 0 ? '+' : ''}${num(l.m, DEC + 1)}</td>`;
    const on = () => { activeRow = l.key; draw(); }, off = () => { activeRow = null; draw(); };
    tr.addEventListener('mouseenter', on); tr.addEventListener('mouseleave', off);
    tr.addEventListener('focus', on); tr.addEventListener('blur', off);
    tr.addEventListener('click', () => pinMode ? togglePin(l.key) : zoomTo(l.start - (l.end - l.start) * 0.15, l.end + (l.end - l.start) * 0.15));
    tb.appendChild(tr);
  });
  highlightRows();
}
function highlightRows() {
  const f = hover ?? activeRow;
  document.querySelectorAll('#rows tr').forEach(tr => tr.classList.toggle('active', tr.dataset.key === f || pinned.has(tr.dataset.key)));
}
function zoomTo(a, b) {
  const span = Math.max(20, b - a);
  a = Math.max(0, a); b = Math.min(N - 1, a + span); a = Math.max(0, b - span);
  view = { a, b }; draw();
}
function nearestLine(px, py) {
  const S = scales(); let best = null, bd = 7;
  lastVis.forEach(l => {
    const x1 = S.x(l.start), y1 = S.y(l.price(l.start)), e = Math.min(l.end, lastBar()), x2 = S.x(e), y2 = S.y(l.price(e));
    const dx = x2 - x1, dy = y2 - y1, t = Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / (dx * dx + dy * dy || 1)));
    const d = Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
    if (d < bd) { bd = d; best = l.key; }
  });
  return best;
}
function togglePin(key) {
  pinned.has(key) ? pinned.delete(key) : pinned.add(key);
  $('pin-clear').hidden = pinned.size === 0;
  highlightRows(); draw();
}

// ---- pointer, keyboard ------------------------------------------------------------------------------------
let drag = null;
// zoom keeping bar c at its place on screen
function zoomAround(c, span) {
  span = Math.min(N, Math.max(20, span));
  const f = (c - view.a) / (view.b - view.a || 1);
  zoomTo(c - f * span, c - f * span + span);
}
cv.addEventListener('wheel', ev => {
  ev.preventDefault();
  const r = cv.getBoundingClientRect();
  zoomAround(scales().inv(ev.clientX - r.left), (view.b - view.a) * Math.exp(ev.deltaY * 0.0015));
}, { passive: false });
// pointers: one finger / mouse pans horizontally (vertical swipes scroll the page, touch-action: pan-y),
// two fingers pinch-zoom around their midpoint
const pointers = new Map();
let pinch = null;
const startDrag = p => { drag = { x: p.x, y: p.y, x0: p.x, y0: p.y, a: view.a, b: view.b, yOff }; cv.classList.add('drag'); };
cv.addEventListener('pointerdown', ev => {
  pointers.set(ev.pointerId, { x: ev.clientX, y: ev.clientY, touch: ev.pointerType === 'touch' });
  cv.setPointerCapture(ev.pointerId);
  if (pointers.size === 2) {
    const [p, q] = [...pointers.values()], r = cv.getBoundingClientRect();
    pinch = { d: Math.hypot(p.x - q.x, p.y - q.y) || 1, span: view.b - view.a, c: scales().inv((p.x + q.x) / 2 - r.left) };
    drag = null; tip.hidden = true;
    return;
  }
  startDrag(pointers.get(ev.pointerId));
});
function endPointer(ev) {
  const p = pointers.get(ev.pointerId);
  const click = ev.type === 'pointerup' && drag && !pinch && pointers.size === 1 && Math.hypot(ev.clientX - drag.x0, ev.clientY - drag.y0) < (p?.touch ? 10 : 4);
  pointers.delete(ev.pointerId);
  if (pinch && pointers.size < 2) { pinch = null; if (pointers.size === 1) startDrag([...pointers.values()][0]); }
  if (!pointers.size) { drag = null; cv.classList.remove('drag'); }
  if (click && pinMode) { const r = cv.getBoundingClientRect(), key = nearestLine(ev.clientX - r.left, ev.clientY - r.top); if (key !== null) togglePin(key); }
}
cv.addEventListener('pointerup', endPointer);
cv.addEventListener('pointercancel', endPointer);
cv.addEventListener('dblclick', () => { yOff = 0; zoomTo(0, N - 1); });
const bias = dir => { const [t, c] = biasWord(dir); return `<b class="${c}">${t}</b>`; };
cv.addEventListener('pointermove', ev => {
  if (!N) return;
  const r = cv.getBoundingClientRect(), px = ev.clientX - r.left, py = ev.clientY - r.top;
  if (pointers.has(ev.pointerId)) pointers.set(ev.pointerId, { ...pointers.get(ev.pointerId), x: ev.clientX, y: ev.clientY });
  if (pinch && pointers.size === 2) {
    const [p, q] = [...pointers.values()];
    zoomAround(pinch.c, pinch.span * pinch.d / (Math.hypot(p.x - q.x, p.y - q.y) || 1));
    return;
  }
  if (drag) {
    const per = (drag.b - drag.a + 1) / (W - M.l - M.r), d = (ev.clientX - drag.x) * per;
    yOff = drag.yOff + (ev.clientY - drag.y) / (H - M.t - M.b);
    zoomTo(drag.a - d, drag.b - d); return;
  }
  const S = scales(), i = Math.max(0, Math.min(N - 1, Math.round(S.inv(px))));
  mouse = { i }; hover = nearestLine(px, py); draw();
  const b = bars[i];
  let html = i > lastBar() ? `<b>${fmt(b.d)}</b><br>Kurs ausgeblendet` : `<b>${fmt(b.d)}</b>${rolls.length ? ' · ' + contractAt(i) : ''}<br>Eröffnung ${num(b.o)}<br>Hoch ${num(b.h)}<br>Tief ${num(b.l)}<br>Schluss ${num(b.c)}`;
  cot.filter(c => (c.pub === i || c.rep === i) && c.pub <= lastBar()).forEach(c => {
    html += `<br>—<br><b>COT netto ${cotLb} W: ${c.n > 0 ? '+' : ''}${c.n} ${bias(c.n > 0 ? 'long' : 'short')}</b><br>Stand Di ${fmt(c.rd)}, bekannt ab ${fmt(bars[c.pub].d)}`;
  });
  if (figures && i <= lastBar()) figures.day(i, settings.figs, figOpt()).forEach(x => { html += `<br>—<br>${bias(x.dir)} <b>${figText(x, num).replace(':', '</b><br>')}`; });
  if (figures && settings.figs.up && i === lastBar()) figures.upgraded(i, figOpt()).forEach(u => { html += `<br>—<br>${bias(u.dir)} <b>${upText(u, num, d => fmt(bars[d].d)).replace(':', '</b><br>')}`; });
  if (events && settings.events) {
    if (i <= lastBar()) events.day(i, settings.events).forEach(e => { html += `<br>—<br>${eventHtml(e)}`; });
    // announced ones: all of them at the last shown candle, on a hidden day only its own
    const soon = events.ahead(lastBar(), settings.events).filter(e => i === lastBar() || lastBar() + e.in === i);
    if (soon.length) html += `<br>—<br><b>Termine</b><br>${soon.map(e => `${whenText(e.in)}: ${esc(e.name)}`).join('<br>')}`;
  }
  const l = hover !== null && byKey.get(hover);
  if (l) html += `<br>—<br><b>${sideName(l.side)}, ${dirName(l.dir)}</b><br>${fmt(bars[l.start].d)} – ${fmt(bars[l.det].d)}<br>` +
    `${l.len.toLocaleString('de-DE')} Tage, ${l.pts} Punkte<br>min_ratio ${l.ratio.toFixed(2).replace('.', ',')}<br>${l.m > 0 ? '+' : ''}${num(l.m, DEC + 1)} pro Tag (${(l.m / TICK).toFixed(1).replace('.', ',')} Ticks)<br>Bruch: ${l.brk != null && l.brk <= lastBar() ? fmt(bars[l.brk].d) : l.brk != null ? 'ausgeblendet' : 'keiner'}`;
  tip.innerHTML = html; showTip(ev);
  tip.style.left = (px > W - 220 ? px - tip.offsetWidth - 14 : px + 14) + 'px';
  tip.style.top = Math.max(4, Math.min(py + 14, H - tip.offsetHeight - 8)) + 'px';
});
cv.addEventListener('pointerleave', () => { mouse = null; hover = null; tip.hidden = true; draw(); });
// zoom buttons (phones): around the as-of day when it is in view, else around the middle
const zoomBtn = k => {
  const c = asOf !== null && asOf >= view.a && asOf <= view.b ? asOf : (view.a + view.b) / 2;
  zoomAround(c, (view.b - view.a) * k);
};
$('zoom-in').addEventListener('click', () => zoomBtn(1 / 1.6));
$('zoom-out').addEventListener('click', () => zoomBtn(1.6));
document.addEventListener('keydown', ev => {
  if (ev.target.closest('input, textarea, select')) return;
  if (ev.key === 'ArrowLeft') { stepAsOf(-1); ev.preventDefault(); }
  if (ev.key === 'ArrowRight') { stepAsOf(1); ev.preventDefault(); }
});
// the button switches the box at the mouse off and on; holding shift hides it as long as the key is down
const showTip = ev => { tip.hidden = ev.shiftKey || !settings.tipBox || !mouse; };
$('tip-on').setAttribute('aria-pressed', settings.tipBox);
$('tip-on').addEventListener('click', ev => { settings.tipBox = !settings.tipBox; persist(); $('tip-on').setAttribute('aria-pressed', settings.tipBox); showTip(ev); });
for (const t of ['keydown', 'keyup']) document.addEventListener(t, ev => { if (ev.key === 'Shift') showTip(ev); });

// ---- lines of the current market / deviation / tolerance -----------------------------------------------------
const tolIn = $('tol'), tolOut = $('tol-out'), asofOut = $('asof-out');
function updateMeta() {
  $('meta').textContent =
    `Kurse: angepasste Endlosreihe (rückwärts verkettet, Faktor je Rollen); die Werte weichen deshalb vom damals notierten Preis ab. ` +
    `Linien ${SPACE_TXT[curSpace]}, Toleranz ${tolText()} (1 Tick = ${num(TICK)}), Mindestlänge 8 Tage, Bruch: ${ruleText('break', settings.brk)}. ` +
    `${DEV_TXT[curDev]}. Bei dieser Einstellung ${(curSet?.n ?? 0).toLocaleString('de-DE')} Linien insgesamt.` +
    (MK.verdict === 'grob' ? ' Achtung: Markt ist für Swaplines grob aufgelöst (tägliche Spanne unter 20 Ticks).' : '');
}
let lineReq = 0;
async function loadLines() {
  const req = ++lineReq, key = setKey();
  tolOut.textContent = `${tolText()} …`;
  asofOut.textContent = asOf === null ? '' : fmt(bars[asOf].d) + (signalInfo && signalInfo.day === asOf ? ` · ${signalInfo.text}` : '');
  try {
    const entry = await setCache.get(key);
    if (req !== lineReq) return;
    if (!entry.set) throw new Error('Toleranz fehlt');
    entry.raw ??= decodeRows(entry.set.l, { bars, tick: TICK, space: entry.space });
    curSet = entry.set; curRaw = entry.raw;
    pendingPins.forEach(k => pinned.add(k)); pendingPins.clear();
    $('pin-clear').hidden = pinned.size === 0;
    hover = null; activeRow = null; tableKey = '';
    tolOut.textContent = tolText();
    updateMeta(); draw();
    prefetch();
  } catch (e) {
    if (req === lineReq) tolOut.textContent = `${tolText()} – Daten fehlen`;
  }
}
// load the neighbouring tolerances of the current market in idle time, as far as the cache limit allows
function prefetch() {
  if (!settings.prefetch) return;
  const tols = tolsOf(), sym = curSym, space = curSpace;
  const next = [tols[curLevel + 1], tols[curLevel - 1]].filter(t => t != null).map(t => setKey(sym, space, t)).filter(key => !setCache.has(key));
  const idle = window.requestIdleCallback ?? (fn => setTimeout(fn, 400));
  next.slice(0, Math.max(0, settings.retention * 3 - 1 - 1)).forEach(key => idle(() => { if (curSym === sym) setCache.get(key).catch(() => {}); }));
}

// ---- as-of mode, random dates, signals ---------------------------------------------------------------------
function hideFuture() { showFuture = false; $('asof-future').setAttribute('aria-pressed', false); }
function setAsOf(i, around = settings.randomView) {
  clearFresh();
  asOf = i;
  yOff = 0;
  if (i !== null) zoomTo(i - around[0], i + around[1]); else zoomTo(0, N - 1);
  loadLines();
}
function stepAsOf(d) {
  if (asOf === null) return;
  const unit = detailLevel(view.b - view.a + 1, settings.lod).unit;
  const i = stepTarget(bars, asOf, d, unit);
  if (i === asOf) return;
  fresh = new Set(changedLines(curRaw, asOf, i).map(lineKeyOf));
  view = { a: view.a + (i - asOf), b: view.b + (i - asOf) };
  asOf = i; loadLines();
}
// any other action ends the highlight of the last step
const clearFresh = () => { if (fresh.size) { fresh = new Set(); tableKey = ''; } };
async function randomSignal() {
  if (!curSet) await loadLines();
  if (!curSet) return;
  const byDay = signalDays(curSet, { bars, tick: TICK, ratio: sel.ratio, near: settings.near, space: curSpace, ...RANGE });
  const day = pickSignal(byDay, Math.random);
  if (day === null) { asofOut.textContent = 'Kein Signal 2015–2025 bei dieser Einstellung.'; return; }
  const sig = byDay.get(day);
  sig.forEach(x => {
    pendingPins.add(x.key);
    if (!sel.l.has(x.cls)) $(`l-${x.cls}`).click();
    if (!sel.s.has(x.up ? 'u' : 'l')) $(x.up ? 's-u' : 's-l').click();
  });
  const nL = sig.filter(x => x.up).length, nS = sig.length - nL;
  signalInfo = { day, text: [nL ? `▲ long${nL > 1 ? ` ×${nL}` : ''}` : '', nS ? `▼ short${nS > 1 ? ` ×${nS}` : ''}` : ''].filter(Boolean).join(' · ') };
  hideFuture();
  setAsOf(day, settings.signalView);
}
$('asof-signal').addEventListener('click', randomSignal);
async function randomScissor() {
  if (!curSet) await loadLines();
  if (!curRaw?.length) return;
  asofOut.textContent = 'Scheren werden gesucht …';
  await new Promise(r => setTimeout(r, 0));
  const byDay = scissorDays(curRaw, { bars, ratio: sel.ratio, minLength: MIN_LEN, horizon: 20, ...RANGE });
  const day = pickSignal(byDay, Math.random);
  if (day === null) { asofOut.textContent = 'Keine Schere 2015–2025 bei dieser Einstellung.'; return; }
  const sig = byDay.get(day);
  // a new scissors replaces earlier marks
  pinned.clear(); pendingPins.clear(); $('pin-clear').hidden = true;
  sig.forEach(x => { pendingPins.add(x.up); pendingPins.add(x.down); });
  // both lines must be visible: switch on their length classes and both sides
  // both lines must be visible: their length classes and both sides on (set directly: a chip can be locked at this zoom)
  for (const c of ['s', 'q', '1', '5']) sel.l.add(c);
  sel.s.add('u'); sel.s.add('l'); syncChips();
  const apex = Math.min(...sig.map(x => x.apex));
  signalInfo = { day, text: `✂ Schere${sig.length > 1 ? ` ×${sig.length}` : ''}, Spitze in ${apex} Handelstag${apex === 1 ? '' : 'en'}` };
  hideFuture();
  setAsOf(day, settings.signalView);
}
$('asof-scissor').addEventListener('click', randomScissor);
// show all kinds of figures a found day consists of, in every size
function showFigs(groups) { settings.figs = { groups: [...new Set([...settings.figs.groups, ...groups])], levels: [0, 1, 2], line: false, up: true }; persist(); figButtons(); }
const rangeDays = () => { let a = bars.findIndex(b => b.d >= RANGE.from), z = bars.findLastIndex(b => b.d <= RANGE.to); if (a < 0 || z < a) { a = 0; z = N - 1; } return [Math.max(a, 30), z]; };
const searching = async text => { asofOut.textContent = text; await new Promise(r => setTimeout(r, 0)); };
function pinOnly(keys) {
  pinned.clear(); pendingPins.clear(); $('pin-clear').hidden = true; keys.forEach(k => pendingPins.add(k));
  if (keys.length) { for (const c of ['s', 'q', '1', '5']) sel.l.add(c); sel.s.add('u'); sel.s.add('l'); syncChips(); }
}
// days with several kinds of signals in one direction; searched once per market, line set and rules
let denseMemo = { raw: null };
async function randomDense() {
  if (!curSet) await loadLines();
  if (!curRaw?.length) return;
  const key = `${sel.ratio}|${settings.near}|${cotLb}`, raw = curRaw;
  if (denseMemo.raw !== raw || denseMemo.key !== key) {
    await searching('Tage mit vielen Signalen werden gesucht …');
    const [from, to] = rangeDays(), kinds = { Trendlinie: new Map(), Schere: new Map(), '1-2-3': new Map(), Figur: new Map(), Kerze: new Map(), COT: new Map() };
    const add = (k, d, g) => { const m = kinds[k]; m.has(d) ? m.get(d).push(g) : m.set(d, [g]); };
    const lines = signalDays(curSet, { bars, tick: TICK, ratio: sel.ratio, near: settings.near, space: curSpace, ...RANGE });
    for (const [d, l] of lines) l.forEach(x => add('Trendlinie', d, x.up ? 1 : -1));
    const sc = scissorDays(raw, { bars, ratio: sel.ratio, minLength: MIN_LEN, horizon: 20, ...RANGE });
    for (const d of sc.keys()) { add('Schere', d, 1); add('Schere', d, -1); }
    for (let d = from; d <= to; d++) for (const x of figures.all(d)) if (!x.open && x.group !== 'spannen') add(x.group === '123' ? '1-2-3' : x.group === 'figuren' ? 'Figur' : 'Kerze', d, x.dir === 'long' ? 1 : -1);
    cot.forEach(c => add('COT', c.pub, Math.sign(c.n)));
    let days = denseDays(kinds, { from, to, min: 4 });
    if (days.size < 5) days = denseDays(kinds, { from, to, min: 3 });
    denseMemo = { raw, key, days, lines, sc };
  }
  const day = pickSignal(denseMemo.days, Math.random);
  if (day === null) { asofOut.textContent = 'Kein solcher Tag 2015–2025 bei dieser Einstellung.'; return; }
  const { dir, kinds } = denseMemo.days.get(day), keys = [];
  for (let d = day; d > day - 5; d--) {
    if (kinds.includes('Trendlinie')) (denseMemo.lines.get(d) ?? []).filter(x => x.up === dir > 0).forEach(x => keys.push(x.key));
    if (kinds.includes('Schere')) (denseMemo.sc.get(d) ?? []).slice(0, 1).forEach(x => keys.push(x.up, x.down));
  }
  pinOnly(keys);
  showFigs(['123', 'figuren', ...(kinds.includes('Kerze') ? ['kerzen'] : [])]);
  signalInfo = { day, text: `${dir > 0 ? '▲ long' : '▼ short'}, ${kinds.length} Arten: ${kinds.join(', ')}` };
  hideFuture();
  setAsOf(day, settings.signalView);
}
$('asof-dense').addEventListener('click', randomDense);
// the evening before the break of a swapline that a chart figure of any size has upgraded
let figMemo = { raw: null };
async function randomFigLine() {
  if (!curSet) await loadLines();
  if (!curRaw?.length) return;
  const raw = curRaw;
  if (figMemo.raw !== raw || figMemo.ratio !== sel.ratio) {
    await searching('Figuren mit Linie werden gesucht …');
    const [from, to] = rangeDays(), days = beforeBreaks(raw, figures.all, from, to, { bars, range: figures.range, ratio: sel.ratio });
    figMemo = { raw, ratio: sel.ratio, days };
  }
  const day = pickSignal(figMemo.days, Math.random);
  if (day === null) { asofOut.textContent = 'Keine Figur mit Linie 2015–2025 bei dieser Einstellung.'; return; }
  const u = figMemo.days.get(day), size = day - Math.min(...u.figs.map(x => x.from));
  pinOnly([lineKeyOf(u.line)]);
  showFigs(['figuren']);
  signalInfo = { day, text: `${u.dir === 'long' ? '▲' : '▼'} ${upText(u, num, d => fmt(bars[d].d))}` };
  hideFuture();
  setAsOf(day, [Math.max(settings.signalView[0], Math.round(size * 1.5)), settings.signalView[1]]);
}
$('asof-figline').addEventListener('click', randomFigLine);
// one of the hurricane signals of all three markets, all years (there are too few for 2015-2025 alone)
async function randomStorm() {
  const have = Object.keys(STORM).filter(s => marketList.some(m => m.sym === s)), all = [];
  for (const sym of have) { const b = (await marketCache.get(sym)).bars.map(x => ({ d: x[0] })); for (const [i, x] of stormDays(evAll, sym, b)) if (i > 60) all.push({ sym, i, d: b[i].d, x }); }
  if (!all.length) { asofOut.textContent = 'Keine Hurrikan-Signale vorhanden.'; return; }
  const p = all[Math.floor(Math.random() * all.length)];
  if (!settings.events) { settings.events = 3; persist(); eventButtons(); }
  hideFuture();
  if (p.sym !== curSym) await loadMarket(p.sym, p.d);
  signalInfo = { day: p.i, text: `Hurrikan ${p.x.dir === 'long' ? '▲ long' : '▼ short'}, ${p.x.text}` };
  setAsOf(p.i, settings.signalView);
}
$('asof-storm').addEventListener('click', randomStorm);
$('asof-prev').addEventListener('click', () => stepAsOf(-1));
$('asof-next').addEventListener('click', () => stepAsOf(1));
$('asof-rand').addEventListener('click', () => {
  hideFuture();
  let a = bars.findIndex(b => b.d >= RANGE.from), z = bars.findLastIndex(b => b.d <= RANGE.to);
  if (a < 0 || z < a) { a = Math.min(320, N - 1); z = Math.max(a, N - 81); }
  setAsOf(a + Math.floor(Math.random() * (z - a + 1)));
});
$('asof-off').addEventListener('click', () => setAsOf(null));
$('asof-future').addEventListener('click', ev => { clearFresh(); showFuture = !showFuture; ev.currentTarget.setAttribute('aria-pressed', showFuture); tableKey = ''; draw(); });
$('pin-mode').addEventListener('click', ev => { pinMode = !pinMode; ev.currentTarget.setAttribute('aria-pressed', pinMode); cv.style.cursor = pinMode ? 'pointer' : ''; });
$('pin-clear').addEventListener('click', () => { pinned.clear(); $('pin-clear').hidden = true; highlightRows(); draw(); });

// ---- filters ---------------------------------------------------------------------------------------------
document.querySelectorAll('[data-z]').forEach(b => b.addEventListener('click', () => {
  const z = b.dataset.z; yOff = 0; z === 'all' ? zoomTo(0, N - 1) : zoomTo(N - 1 - +z, N - 1);
}));
const syncChips = () => {
  document.querySelectorAll('[data-l]').forEach(b => b.setAttribute('aria-pressed', sel.l.has(b.dataset.l)));
  document.querySelectorAll('[data-s]').forEach(b => b.setAttribute('aria-pressed', sel.s.has(b.dataset.s)));
  document.querySelectorAll('[data-dev]').forEach(b => b.setAttribute('aria-pressed', b.dataset.dev === curDev));
  document.querySelectorAll('[data-space]').forEach(b => b.setAttribute('aria-pressed', b.dataset.space === curSpace));
  document.querySelectorAll('[data-cot]').forEach(b => b.setAttribute('aria-pressed', +b.dataset.cot === cotLb));
  tolIn.value = curLevel;
  $('ratio').value = sel.ratio; $('ratio-out').textContent = sel.ratio === 0 ? 'aus' : sel.ratio.toFixed(2).replace('.', ',');
};
const toggle = (attr, set) => document.querySelectorAll(`[data-${attr}]`).forEach(b => b.addEventListener('click', () => {
  const v = b.dataset[attr];
  set.has(v) ? set.delete(v) : set.add(v);
  b.setAttribute('aria-pressed', set.has(v));
  clearFresh(); tableKey = ''; draw();
}));
toggle('l', sel.l); toggle('s', sel.s);
$('counter-grey').setAttribute('aria-pressed', settings.counterGrey);
$('counter-grey').addEventListener('click', () => { settings.counterGrey = !settings.counterGrey; $('counter-grey').setAttribute('aria-pressed', settings.counterGrey); persist(); draw(); });
tolIn.addEventListener('input', () => { clearFresh(); curLevel = +tolIn.value; loadLines(); });
document.querySelectorAll('[data-space]').forEach(b => b.addEventListener('click', () => { clearFresh(); curSpace = b.dataset.space; syncChips(); loadLines(); }));
// only −0.5/+2 is computed; the other deviations stay visible but greyed out
document.querySelectorAll('[data-dev]').forEach(b => { if (b.dataset.dev !== DEV) { b.disabled = true; b.title = 'Für diese Deviation sind keine Linien gerechnet'; } });
$('ratio').addEventListener('input', () => {
  sel.ratio = +$('ratio').value;
  $('ratio-out').textContent = sel.ratio === 0 ? 'aus' : sel.ratio.toFixed(2).replace('.', ',');
  tableKey = ''; draw();
});

// ---- COT net signals ---------------------------------------------------------------------------------------
let cotAll = null, cotLb = settings.cot, cot = [];
function prepareCot() {
  cot = [];
  const rows = cotAll && MK && cotAll[MK.sym] && cotAll[MK.sym][cotLb];
  if (!rows || !cotLb) return;
  const firstAt = d => { const i = bars.findIndex(b => b.d >= d); return i < 0 ? null : i; };
  rows.forEach(([rd, n]) => {
    const t = new Date(rd + 'T12:00:00Z'); t.setUTCDate(t.getUTCDate() + 3);
    const rep = firstAt(rd), pub = firstAt(t.toISOString().slice(0, 10));
    if (rep !== null && pub !== null) cot.push({ rep, pub, n, rd });
  });
}
document.querySelectorAll('[data-cot]').forEach(b => b.addEventListener('click', () => { cotLb = +b.dataset.cot; syncChips(); prepareCot(); draw(); }));

// ---- markets, favourites -----------------------------------------------------------------------------------
const mktSel = $('mkt'), favBtn = $('fav');
function buildDropdown() {
  mktSel.innerHTML = '';
  groupMarkets(marketList, settings.favorites).forEach(g => {
    const og = document.createElement('optgroup'); og.label = g.label;
    g.markets.forEach(m => {
      const o = document.createElement('option'); o.value = m.sym;
      o.textContent = `${settings.favorites.includes(m.sym) ? '★ ' : ''}${m.name} (${m.sym})${m.verdict === 'grob' ? ' – grob' : ''}`;
      og.appendChild(o);
    });
    mktSel.appendChild(og);
  });
  mktSel.value = curSym;
  const on = settings.favorites.includes(curSym);
  favBtn.textContent = on ? '★' : '☆'; favBtn.setAttribute('aria-pressed', on);
  favBtn.title = on ? 'Aus den Favoriten entfernen' : 'Zu den Favoriten';
}
favBtn.addEventListener('click', () => { settings.favorites = toggleFavorite(settings.favorites, curSym); persist(); buildDropdown(); });
async function loadMarket(sym, date) {
  MK = await marketCache.get(sym);
  curSym = sym;
  bars = MK.bars.map(([d, o, h, l, c]) => ({ d, o, h, l, c })); N = bars.length;
  TICK = MK.tick; DEC = MK.dec;
  const idx = new Map(bars.map((b, i) => [b.d, i]));
  rolls = MK.rolls.map(([d, from, to]) => [idx.get(d), from, to]).filter(r => r[0] !== undefined);
  prepareCot(); buildDropdown(); figures = figureLayer(bars, TICK); events = evAll && eventLayer(evAll, sym, bars);
  $('title').textContent = `${MK.name} (${MK.sym}) – Swaplines ${MK.from.slice(0, 4)}–${MK.to.slice(0, 4)}`;
  $('eyebrow').textContent = `${MK.sym} · ${MK.cat} · Tageskerzen · Fenster = ganze Historie`;
  curSet = null; curRaw = []; pinned.clear(); hover = null; activeRow = null; tableKey = ''; aggKey = '';
  const i = date ? bars.findIndex(b => b.d >= date) : -1;
  i >= 0 ? setAsOf(i) : setAsOf(null);
}
mktSel.addEventListener('change', () => loadMarket(mktSel.value, asOf !== null ? bars[asOf].d : null));

// ---- settings panel -----------------------------------------------------------------------------------------
const SET_FIELDS = [
  ['set-rand-a', v => settings.randomView[0] = v, () => settings.randomView[0]], ['set-rand-b', v => settings.randomView[1] = v, () => settings.randomView[1]],
  ['set-sig-a', v => settings.signalView[0] = v, () => settings.signalView[0]], ['set-sig-b', v => settings.signalView[1] = v, () => settings.signalView[1]],
  ['set-near', v => settings.near = v, () => settings.near], ['set-ret', v => { settings.retention = v; makeCaches(); }, () => settings.retention],
  ['set-week', v => settings.lod.week = v, () => settings.lod.week], ['set-month', v => settings.lod.month = v, () => settings.lod.month],
];
SET_FIELDS.forEach(([id, set, get]) => {
  const el = $(id); el.value = get();
  el.addEventListener('change', () => { const v = +el.value; if (Number.isFinite(v) && v >= +el.min) { set(v); persist(); lockedNow = ''; draw(); } else el.value = get(); });
});
// break rule: choice and number fields come from the rule itself (rules.mjs), so an added rule shows up here on its own
function breakFields() {
  const box = $('set-brk'), pick = document.createElement('select'), rule = rulesFor('break').find(r => r.id === settings.brk.id);
  const change = spec => { settings.brk = ruleSpec('break', spec); persist(); clearFresh(); loadLines(); };
  pick.setAttribute('aria-label', 'Bruchregel');
  rulesFor('break').forEach(r => pick.add(new Option(r.label, r.id, false, r.id === rule.id)));
  pick.addEventListener('change', () => { change({ id: pick.value }); breakFields(); });
  box.replaceChildren(pick, ...Object.entries(rule.params).map(([k, p]) => {
    const l = document.createElement('label'), i = document.createElement('input');
    Object.assign(i, { type: 'number', min: p.min ?? '', step: p.step ?? 'any', value: settings.brk[k] });
    i.addEventListener('change', () => { change({ ...settings.brk, [k]: i.value === '' ? NaN : +i.value }); i.value = settings.brk[k]; });
    l.append(`${p.label} `, i); return l;
  }));
}
breakFields();
// chart figures: groups, sizes, only at a swapline
function figButtons() {
  $('figs').replaceChildren(...figChips(settings.figs).map(([, text, on, next, title]) => {
    const b = document.createElement('button');
    Object.assign(b, { className: 'chip', textContent: text, title }); b.setAttribute('aria-pressed', on);
    b.addEventListener('click', () => { settings.figs = next; persist(); figButtons(); draw(); });
    return b;
  }));
}
figButtons();
function eventButtons() {
  $('events').replaceChildren(...evChips(settings.events).map(([n, text, on]) => {
    const b = document.createElement('button');
    Object.assign(b, { className: 'chip', textContent: text }); b.setAttribute('aria-pressed', on);
    b.addEventListener('click', () => { settings.events = n; persist(); eventButtons(); draw(); });
    return b;
  }));
}
eventButtons();
// playing trades through from the day shown (play.mjs), in windows on top of the chart
let playing = false;
async function play() {
  const out = $('play-note');
  if (asOf === null) { out.textContent = 'Erst einen Stichtag wählen.'; return; }
  if (playing) return;
  playing = true; out.textContent = '';
  const space = curSpace, level = curLevel, mark = pinnedLines().map(l => snapshot(l, asOf, MIN_LEN)).filter(Boolean);
  try {
    await openPlay({ sym: curSym, date: bars[asOf].d, prefs: settings.play, save: persist, favorites: settings.favorites, ratio: sel.ratio,
      first: mark.length === 1 ? mark[0] : null,
      source: async sym => {
        const mk = await marketCache.get(sym), tol = mk.tol?.[space]?.[level], b = mk.bars.map(([d, o, h, l, c]) => ({ d, o, h, l, c }));
        const e = tol == null ? null : await setCache.get(setKey(sym, space, tol)).catch(() => null);
        return { name: `${mk.name} (${sym})`, dec: mk.dec, market: { sym, tick: mk.tick, multiplier: mk.multiplier }, bars: b, rolls: mk.rolls, raw: e?.set ? decodeRows(e.set.l, { bars: b, tick: mk.tick, space }) : null };
      } });
  } catch (e) { out.textContent = `Geht nicht: ${e.message}`; }
  playing = false;
}
function playButtons() {
  const btn = (text, attrs, fn) => { const b = document.createElement('button'); Object.assign(b, { className: 'chip', textContent: text, ...attrs }); b.addEventListener('click', fn); return b; };
  const name = MODES.find(([m]) => m === settings.play.mode)[1];
  $('play-modes').replaceChildren(...MODES.map(([m, t]) => { const b = btn(t, {}, () => { settings.play.mode = m; persist(); playButtons(); }); b.setAttribute('aria-pressed', m === settings.play.mode); return b; }));
  $('play-go').replaceChildren(btn(`▶ ${name} durchspielen`, { id: 'play-start' }, play));
}
playButtons();
$('set-prefetch').checked = settings.prefetch;
$('set-prefetch').addEventListener('change', ev => { settings.prefetch = ev.target.checked; persist(); });
$('set-save').addEventListener('click', () => {
  Object.assign(settings, { market: curSym, space: curSpace, level: curLevel, dev: curDev, lengths: [...sel.l], sides: [...sel.s], ratio: sel.ratio, cot: cotLb });
  $('set-note').textContent = persist() ? 'Gespeichert. Der Chart startet künftig mit dieser Auswahl.' : 'Speichern nicht möglich (Browser-Speicher gesperrt).';
});
$('set-reset').addEventListener('click', () => {
  const fav = settings.favorites;
  Object.assign(settings, structuredClone(DEFAULTS), { favorites: fav, play: settings.play });
  persist(); SET_FIELDS.forEach(([id, , get]) => $(id).value = get()); $('set-prefetch').checked = settings.prefetch;
  makeCaches(); breakFields(); figButtons(); eventButtons(); loadLines(); $('set-note').textContent = 'Standardwerte wiederhergestellt (Favoriten bleiben).';
});

// ---- start ------------------------------------------------------------------------------------------------
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', draw);
new MutationObserver(draw).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
window.addEventListener('resize', resize);
syncChips();
resize();
const [mk, j, ca, ev] = await Promise.all([
  fetchJSON('markets.json'),
  fetch('asof.json', { cache: 'no-store' }).then(r => r.ok ? r.json() : null).catch(() => null),
  fetch('cot_net.json').then(r => r.ok ? r.json() : null).catch(() => null),
  fetch('events.json').then(r => r.ok ? r.json() : null).catch(() => null),
]);
marketList = mk; cotAll = ca; evAll = ev;
const asked = /^#markt=(\w+)$/.exec(location.hash)?.[1]; // from the morning overview
const start = mk.some(m => m.sym === asked) ? asked : j?.market && mk.some(m => m.sym === j.market) ? j.market : mk.some(m => m.sym === curSym) ? curSym : mk[0].sym;
await loadMarket(start, start === asked ? undefined : j?.date);
