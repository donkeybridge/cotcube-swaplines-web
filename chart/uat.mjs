// UAT page (phase 5: sessions): list of sessions, new session with hidden random start day, session screen with
// today's chart (real dates only), account, lock window, countdown to the next candle, pause notice, protocol and
// backup. State lives in the artifact's db (server) or, without it, in this browser. Orders follow in phase 6.
import { decodeTolerance, decodeRows, linesInView, loadSettings } from './core.mjs';
import { startSession, sync, sessionView, listSessions, saveSession, openSession } from './uat/core/session.mjs';
import { replay } from './uat/core/state.mjs';
import { nextRollover } from './uat/core/calendar.mjs';
import { holidays as holidaysOf } from './uat/core/holidays.mjs';
import { dbStore } from './uat/core/dbstore.mjs';
import { localStore, saveEvents } from './uat/core/store.mjs';
import { exportBackup, importBackup } from './uat/core/backup.mjs';

const RULESET = 1, DATA = 'v3-2026-12-24';
const root = document.getElementById('uat-root');
const storage = (() => { try { return window.localStorage; } catch { return null; } })();
const chartSettings = loadSettings(storage, { tol: 5, dev: '0.5-2', lengths: ['q'], sides: ['u', 'l'], ratio: 0.15 });
const LEN_TXT = { 5: '> 5 J', 1: '1–5 J', q: '3 M–1 J', s: '< 3 M' };

// --- small DOM helpers (all text via textContent) -------------------------------------------------------------
function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of kids.flat()) if (c != null && c !== false) el.append(c instanceof Node ? c : String(c));
  return el;
}
const usd = x => x.toLocaleString('de-DE', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
const num = (x, d = 2) => x.toLocaleString('de-DE', { minimumFractionDigits: d, maximumFractionDigits: d });
const WD = ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'];
const dmy = ymd => { const [y, m, d] = ymd.split('-'); return `${WD[new Date(ymd + 'T12:00:00Z').getUTCDay()]} ${d}.${m}.${y}`; };
const berlinTime = t => t.toLocaleString('de-DE', { timeZone: 'Europe/Berlin', weekday: 'short', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
const fetchJSON = async url => { const r = await fetch(url); if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json(); };
const withTimeout = (p, ms) => Promise.race([p, new Promise(res => setTimeout(() => res(null), ms))]);

// --- storage: db on the server, else this browser -------------------------------------------------------------
let store, anchorStore, serverOk = false, markets = [];
const marketName = sym => markets.find(m => m.sym === sym)?.name ?? sym;
const marketCache = new Map();
async function loadMarket(sym) {
  if (!marketCache.has(sym)) marketCache.set(sym, fetchJSON(`market_${sym}.json`).then(m => ({ ...m, bars: m.bars.map(([d, o, h, l, c]) => ({ d, o, h, l, c })) })));
  return marketCache.get(sym);
}

function frame(...kids) {
  root.replaceChildren(h('div', { class: 'wrap' },
    h('header', {},
      h('div', { class: 'eyebrow' }, 'UAT · Papierhandel in Echtzeit'),
      h('div', { class: 'uat-top' }, h('h1', {}, 'Sitzungen'), h('button', { class: 'chip', onclick: () => { location.hash = ''; location.reload(); } }, '← Chart'))),
    serverOk ? null : h('p', { class: 'uat-note warn' }, 'Server-Speicher nicht verfügbar: Sitzungen werden nur in diesem Browser gespeichert, der Anker liegt ebenfalls hier.'),
    ...kids));
}

// --- list and new session -------------------------------------------------------------------------------------
async function showList(message) {
  const list = await listSessions(store);
  const sel = h('select', { id: 'uat-mkt', 'aria-label': 'Markt' });
  const byCat = Map.groupBy ? Map.groupBy(markets, m => m.cat) : markets.reduce((m, x) => m.set(x.cat, [...(m.get(x.cat) ?? []), x]), new Map());
  for (const [cat, ms] of byCat) sel.append(h('optgroup', { label: cat }, ms.map(m => h('option', { value: m.sym, selected: m.sym === 'GC' }, `${m.name} (${m.sym})`))));
  const cap = h('input', { type: 'number', id: 'uat-cap', min: 1000, step: 1000, value: 50000 });
  const status = h('p', { class: 'uat-note', role: 'status' }, message ?? '');
  const start = h('button', { class: 'chip primary', onclick: async () => {
    start.disabled = true; status.textContent = 'Starttag wird verdeckt gezogen …';
    try { await newSession(sel.value, +cap.value); } catch (e) { status.textContent = `Fehler: ${e.message}`; start.disabled = false; }
  } }, 'Sitzung starten');
  frame(
    list.length ? h('div', { class: 'table-wrap' }, h('table', {},
      h('thead', {}, h('tr', {}, h('th', {}, 'Markt'), h('th', { class: 'num' }, 'Startkapital'), h('th', {}, 'Begonnen'), h('th', {}, ''))),
      h('tbody', {}, list.map(s => h('tr', {},
        h('td', {}, `${marketName(s.market)} (${s.market})`), h('td', { class: 'num' }, usd(s.startCapital)),
        h('td', {}, dmy(new Date(s.startedAt).toISOString().slice(0, 10))),
        h('td', {}, h('button', { class: 'chip', onclick: () => showSession(s.id) }, 'Öffnen'))))))) : h('p', { class: 'uat-note' }, 'Noch keine Sitzung.'),
    h('section', { class: 'panel uat-new' },
      h('h2', {}, 'Neue Sitzung'),
      h('label', { for: 'uat-mkt' }, 'Markt'), sel,
      h('label', { for: 'uat-cap' }, 'Startkapital (USD)'), cap,
      h('p', { class: 'help' }, 'Empfehlung: 50.000 $ oder der Betrag, mit dem du live gehen willst. Der Starttag wird verdeckt zufällig gezogen (2010–2020) und ist für dich „heute“. Jeden echten Handelstag um 22:30 kommt die nächste Kerze.'),
      start, status));
}

async function newSession(sym, capital) {
  const mk = await loadMarket(sym);
  const id = Array.from(crypto.getRandomValues(new Uint8Array(6)), b => b.toString(36).padStart(2, '0')).join('').slice(0, 10);
  const rng = () => crypto.getRandomValues(new Uint32Array(1))[0] / 2 ** 32;
  let ev = await startSession({ id, meta: { sym, tick: mk.tick, multiplier: mk.multiplier, rolls: mk.rolls }, bars: mk.bars, rng,
    now: new Date(), startCapital: capital, ruleset: RULESET, data: DATA });
  await saveSession(store, anchorStore, ev);
  await showSession(id);
}

// --- session screen -------------------------------------------------------------------------------------------
let timer = null;
async function showSession(id) {
  clearInterval(timer);
  let { events, notice } = await openSession(store, anchorStore, id);
  const start = events[0].data, mk = await loadMarket(start.market);
  const meta = { sym: start.market, tick: start.tick, multiplier: start.multiplier, rolls: mk.rolls };
  const hs = holidaysOf(start.holidays ?? ['DE'], +events[0].ts.slice(0, 4), new Date().getUTCFullYear() + 1);
  let span = 250, back = 0; // visible bars, bars between the right edge and today (negative: free space after today)

  const lineSet = await loadLines(start.market, mk);
  const canvas = h('canvas', { class: 'uat-cv', role: 'img', 'aria-label': 'Kerzenchart bis heute mit Swaplines' });
  const tip = h('div', { class: 'tip', hidden: true });
  const info = h('div', { class: 'uat-info' }), banner = h('div'), log = h('ol', { class: 'uat-log' });
  const spans = [[63, '3 M'], [125, '6 M'], [250, '1 J'], [500, '2 J']];
  const spanChips = h('div', { class: 'chips' }, spans.map(([n, t]) => h('button', { class: 'chip', 'aria-pressed': String(n === span), onclick: e => {
    span = n; back = -Math.round(n * 0.15); spanChips.querySelectorAll('.chip').forEach(c => c.setAttribute('aria-pressed', String(c === e.target))); render();
  } }, t)));
  const backupNote = h('p', { class: 'uat-note', role: 'status' });
  const fileIn = h('input', { type: 'file', accept: '.swb,.txt', hidden: true, onchange: async () => {
    try {
      const text = await fileIn.files[0].text(), r = await importBackup(text, anchorStore);
      if (r.events[0].session !== id) throw new Error('Sicherung gehört zu einer anderen Sitzung');
      await saveEvents(store, r.events);
      backupNote.textContent = r.notice ? `Eingespielt. Hinweis: ${r.notice}` : 'Eingespielt.';
      events = r.events; await tick(true);
    } catch (e) { backupNote.textContent = `Nicht eingespielt: ${e.message}`; }
    fileIn.value = '';
  } });

  frame(
    h('div', { class: 'uat-top' }, h('button', { class: 'chip', onclick: () => { clearInterval(timer); showList(); } }, '← Sitzungen'),
      h('h2', {}, `${marketName(start.market)} (${start.market})`)),
    notice ? h('p', { class: 'uat-note warn' }, notice) : null,
    banner, info,
h('div', { class: 'chart' }, canvas, tip, h('div', { class: 'zoombtns' },
  h('button', { 'aria-label': 'Herauszoomen', onclick: () => zoom(1.25) }, '−'), h('button', { 'aria-label': 'Hineinzoomen', onclick: () => zoom(0.8) }, '+'))), spanChips,
h('p', { class: 'note' }, 'Mausrad oder + / − zoomt, Ziehen verschiebt (heute bis zur Mitte, rechts davon der weitere Verlauf der Linien), Doppelklick setzt zurück.'),
    h('p', { class: 'note' }, `Linien wie im Chart gespeichert: Toleranz ${chartSettings.tol} Ticks, Deviation ${chartSettings.dev === '0' ? 'aus' : chartSettings.dev.replace('-', ' / +').replace(/^/, '−')}, min_ratio ${num(chartSettings.ratio)}, Längen ${chartSettings.lengths.map(l => LEN_TXT[l]).join(', ')}.`),
    h('section', { class: 'panel' }, h('h2', {}, 'Orders'), h('p', { class: 'help' }, 'Ordereingabe kommt in Phase 6.')),
    h('section', { class: 'panel' }, h('h2', {}, 'Sicherung'),
      h('div', { class: 'chips' },
        h('button', { class: 'chip', onclick: async () => {
          const dl = await withTimeout(window.claude?.use?.('downloads') ?? Promise.resolve(null), 5000);
          if (!dl) { backupNote.textContent = 'Herunterladen ist hier nicht verfügbar.'; return; }
          try { await dl.save({ filename: `uat_${start.market}_${id}.swb`, data: await exportBackup(events) }); backupNote.textContent = 'Sicherung gespeichert.'; }
          catch (e) { backupNote.textContent = e.code === 'declined' ? 'Abgebrochen.' : `Nicht gespeichert: ${e.message}`; }
        } }, 'Sicherung herunterladen'),
        h('button', { class: 'chip', onclick: () => fileIn.click() }, 'Sicherung einspielen'), fileIn),
      backupNote),
    h('details', { class: 'help' }, h('summary', {}, 'Protokoll'), log));

  let view = null;
  async function tick(force = false) {
    const now = new Date();
    const next = await sync(events, { bars: mk.bars, meta, now });
    if (next.length !== events.length) { events = next; await saveSession(store, anchorStore, events); }
    else if (!force && view) { render(); return; }
    view = sessionView(await replay(events), { bars: mk.bars, events, now });
    render();
  }
  function render() {
    const now = new Date(), v = view, nr = nextRollover(now, { holidays: hs }), mins = Math.max(0, Math.round((nr - now) / 60000));
    const pos = v.position.qty === 0 ? 'keine' : `${v.position.qty > 0 ? 'long' : 'short'} ${num(Math.abs(v.position.qty))} @ ${num(v.position.avg, 2)}`;
    const kv = (k, v, cls) => h('div', {}, h('dt', {}, k), h('dd', { class: cls }, v));
    info.replaceChildren(h('dl', { class: 'uat-kv' },
      kv('Heute', dmy(v.bars.at(-1).d)),
      kv('Konto', `${usd(v.equity)} (Start ${usd(v.startCapital)})`),
      kv('Position', pos),
      kv('Ordereingabe', v.locked ? 'gesperrt bis 22:30 (US-Sitzung)' : 'frei', v.locked ? 'locked' : 'open'),
      kv('Nächste Kerze', v.ended ? 'keine mehr – die Daten sind zu Ende' : `${berlinTime(nr)} (in ${Math.floor(mins / 60)} h ${mins % 60} min)`)));
    banner.replaceChildren(v.pauseIn == null ? '' : h('p', { class: 'uat-note gm' }, h('b', {}, 'Spielleiter: '),
      v.pauseIn === 1 ? 'Mit der nächsten Kerze beginnt die Feiertagspause (Weihnachten bis Neujahr).' : `In ${v.pauseIn} Handelstagen beginnt die Feiertagspause (Weihnachten bis Neujahr).`,
      ' Vor der Pause werden alle Einstiegsorders gelöscht; Ausstiege und Stops bleiben stehen. Die Pause läuft ohne Zeitverlust durch.'));
    log.replaceChildren(...events.slice(-30).reverse().map(e => h('li', {}, `${berlinTime(new Date(e.ts))} · ${eventText(e)}`)));
    geo = draw(canvas, v.bars, lineSet, mk.bars.length, win());
  }
  // window [a, b] of bar indices; b may lie up to half a window beyond today (free space for the lines' course)
  let geo = null;
  const win = () => {
    const day = view.bars.length - 1;
    span = Math.max(20, Math.min(span, day + 1));
    back = Math.max(-Math.floor(span / 2), Math.min(back, day + 1 - span));
    const b = day - back;
    return { a: b - span + 1, b };
  };
  const reset = () => { span = 250; back = -Math.round(span * 0.15); };
  const zoom = (f, at = 0.5) => {
    const { a, b } = win(), keep = a + (b - a) * at, n = Math.round(span * f);
    span = n; back = view.bars.length - 1 - Math.round(keep + (n - 1) * (1 - at)); render();
  };
  canvas.addEventListener('wheel', e => { e.preventDefault(); const r = canvas.getBoundingClientRect(); zoom(e.deltaY > 0 ? 1.15 : 0.87, (e.clientX - r.left) / r.width); }, { passive: false });
  canvas.addEventListener('dblclick', () => { reset(); render(); });
  let drag = null;
  canvas.addEventListener('pointerdown', e => { drag = { x: e.clientX, back }; canvas.setPointerCapture(e.pointerId); canvas.classList.add('drag'); });
  canvas.addEventListener('pointerup', () => { drag = null; canvas.classList.remove('drag'); });
  canvas.addEventListener('pointerleave', () => { tip.hidden = true; });
  canvas.addEventListener('pointermove', e => {
    if (!geo) return;
    const r = canvas.getBoundingClientRect(), x = e.clientX - r.left;
    if (drag) { back = drag.back + Math.round((e.clientX - drag.x) / geo.xw); tip.hidden = true; render(); return; }
    const b = view.bars[geo.index(x)];
    if (!b) { tip.hidden = true; return; }
    tip.replaceChildren(h('b', {}, dmy(b.d)), h('br'), `O ${num(b.o, geo.dec)}  H ${num(b.h, geo.dec)}`, h('br'), `L ${num(b.l, geo.dec)}  C ${num(b.c, geo.dec)}`);
    tip.hidden = false;
    tip.style.left = `${Math.max(8, Math.min(x + 14, r.width - tip.offsetWidth - 8))}px`;
    tip.style.top = `${Math.max(8, e.clientY - r.top - 70)}px`;
  });
  reset();
  await tick(true);
  timer = setInterval(() => tick().catch(e => console.error(e)), 30000);
}

function eventText(e) {
  switch (e.type) {
    case 'session.start': return `Sitzung begonnen, Startkapital ${usd(e.data.startCapital)}`;
    case 'day.settle': return 'Neue Kerze';
    case 'pause.skip': return `Feiertagspause übersprungen (${e.data.to - e.data.from + 1} Tage)`;
    case 'order.autocancel': return `Einstiegsorder ${e.data.id} vor der Pause gelöscht`;
    case 'checkpoint': return 'Kontrollpunkt';
    default: return e.type;
  }
}

// --- lines and drawing ----------------------------------------------------------------------------------------
async function loadLines(sym, mk) {
  const dev = chartSettings.dev === '0' ? '0-0' : chartSettings.dev;
  try {
    const r = await fetch(`v2/lines_${sym}_${dev}.txt`);
    if (!r.ok) return null;
    const set = await decodeTolerance(await r.text(), chartSettings.tol);
    return set ? decodeRows(set.l, { bars: mk.bars, tick: mk.tick }) : null;
  } catch { return null; }
}

function draw(canvas, vb, raw, N, { a, b: last }) {
  const dpr = window.devicePixelRatio || 1, W = canvas.clientWidth, H = canvas.clientHeight;
  canvas.width = W * dpr; canvas.height = H * dpr;
  const g = canvas.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, W, H);
  const css = getComputedStyle(document.documentElement), col = n => css.getPropertyValue(n).trim();
  const day = vb.length - 1, span = last - a + 1, pad = { l: 8, r: 64, t: 10, b: 24 };
  const end = Math.min(last, day), vis = vb.slice(a, end + 1);
  let lo = Math.min(...vis.map(b => b.l)), hi = Math.max(...vis.map(b => b.h));
  const m = (hi - lo) * 0.06 || 1; lo -= m; hi += m;
  const xw = (W - pad.l - pad.r) / span, X = j => pad.l + (j - a + 0.5) * xw, Y = p => pad.t + (hi - p) / (hi - lo) * (H - pad.t - pad.b);
  // grid and price axis
  g.font = '11px "IBM Plex Mono", monospace'; g.fillStyle = col('--ink-3'); g.strokeStyle = col('--grid'); g.lineWidth = 1;
  for (let k = 0; k <= 5; k++) { const p = lo + (hi - lo) * k / 5, y = Y(p); g.beginPath(); g.moveTo(pad.l, y); g.lineTo(W - pad.r, y); g.stroke(); g.fillText(num(p, p < 10 ? 4 : 2), W - pad.r + 6, y + 4); }
  // date axis: first trading day of each month (or quarter on long spans)
  const every = span > 260 ? 3 : 1;
  for (let j = a + 1; j <= end; j++) {
    const m0 = +vb[j - 1].d.slice(5, 7), m1 = +vb[j].d.slice(5, 7);
    if (m0 !== m1 && (m1 - 1) % every === 0) g.fillText(`${vb[j].d.slice(5, 7)}/${vb[j].d.slice(2, 4)}`, X(j) - 14, H - 6);
  }
  // swaplines known today
  if (raw) {
    const sel = { l: new Set(chartSettings.lengths), s: new Set(chartSettings.sides), ratio: chartSettings.ratio };
    for (const l of linesInView(raw, { asOf: day, N, sel, view: { a, b: last }, lastBar: last })) {
      const s = Math.max(l.t[0], a), e = l.b != null && l.b <= day ? l.b : last, p = j => l.p - l.m * (l.e - j);
      g.strokeStyle = col(l.s === 'u' ? '--supply' : '--demand'); g.lineWidth = 1.4;
      g.setLineDash([]); g.beginPath(); g.moveTo(X(s), Y(p(s))); g.lineTo(X(Math.min(l.e, e)), Y(p(Math.min(l.e, e)))); g.stroke();
      if (e > l.e) { g.setLineDash([5, 4]); g.beginPath(); g.moveTo(X(Math.max(l.e, s)), Y(p(Math.max(l.e, s)))); g.lineTo(X(e), Y(p(e))); g.stroke(); }
      if (l.b === day && last === day) { g.setLineDash([]); const x = X(day), y = Y(p(day)); g.beginPath(); g.moveTo(x - 4, y - 4); g.lineTo(x + 4, y + 4); g.moveTo(x + 4, y - 4); g.lineTo(x - 4, y + 4); g.stroke(); }
    }
    g.setLineDash([]);
  }
  // today: thin vertical line when there is free space on the right
  if (last > day) { g.strokeStyle = col('--ink-3'); g.setLineDash([2, 4]); g.beginPath(); g.moveTo(X(day) + xw / 2, pad.t); g.lineTo(X(day) + xw / 2, H - pad.b); g.stroke(); g.setLineDash([]); }
  // candles
  for (let j = a; j <= end; j++) {
    const b = vb[j], x = X(j), up = b.c >= b.o;
    g.strokeStyle = g.fillStyle = col(up ? '--bull' : '--bear');
    g.beginPath(); g.moveTo(x, Y(b.h)); g.lineTo(x, Y(b.l)); g.stroke();
    const bw = Math.max(1, xw * 0.6), y0 = Y(Math.max(b.o, b.c)), y1 = Y(Math.min(b.o, b.c));
    g.fillRect(x - bw / 2, y0, bw, Math.max(1, y1 - y0));
  }
  const dec = Math.max(0, Math.min(6, Math.ceil(-Math.log10((hi - lo) / 400))));
  return { xw, dec, index: x => Math.max(a, Math.min(end, a + Math.floor((x - pad.l) / xw))) };
}

// --- start ------------------------------------------------------------------------------------------------------
root.replaceChildren(h('div', { class: 'wrap' }, h('p', { class: 'uat-note' }, 'Verbinde mit dem Server-Speicher …')));
const db = await withTimeout(window.claude?.use?.('db') ?? Promise.resolve(null), 15000);
serverOk = !!db;
store = anchorStore = db ? dbStore(db) : localStore(storage);
markets = await fetchJSON('markets.json').catch(() => []);
showList().catch(e => root.replaceChildren(h('p', { class: 'uat-note warn' }, `Fehler: ${e.message}`)));
