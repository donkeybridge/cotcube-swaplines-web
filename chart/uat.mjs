// UAT page (phase 5: sessions = accounts): list of accounts, new account (start capital; markets, signal rules and
// margin-call rule are parameters with defaults), account screen with one chart per market (real dates only, own
// hidden start day each), account with margin and margin call, lock window, countdown to the next candle, pause
// notices, protocol and backup. State lives in the artifact's db (server) or, without it, in this browser.
// Orders (phase 6): ticket for the current market, standing orders, order prices in the chart.
// Practice accounts: the next candle on a button press instead of real time; both kinds can look back candle by candle.
// Accounting (phase 7): protective stop required for entries, size for 1 % risk, trades in R and Van Tharp statistics.
import { decodeTolerance, decodeRows, linesInView, signalDays, loadSettings, priceAt } from './core.mjs';
import { figureLayer, drawFigures, figText, biasWord, figChips, drawUpgraded, upText, cleanFigs, FIG_DEFAULT } from './figures.mjs';
import { DEFAULT_PARAMS, startSession, sync, step, sessionNow, sessionView, listSessions, saveSession, openSession, deleteSession } from './uat/core/session.mjs';
import { replay } from './uat/core/state.mjs';
import { upcast } from './uat/core/migrate.mjs';
import { eventLayer, drawEvents, drawStorm, eventLines, eventTitle, eventValues, evChips, whenText, cleanLevel } from './events.mjs';
import { nextRollover, isOrderLocked as lockedAt } from './uat/core/calendar.mjs';
import { placeOrder, cancelOrder, modifyOrder, planRoll, setAutoExit, lastCandles, EXIT_DAYS } from './uat/core/orders.mjs';
import { applyBreaks, rulesFor, ruleSpec, ruleText, BREAK_DEFAULT, BREAK_OLD, STOP_DEFAULT } from './uat/core/rules.mjs';
import { riskSize, trades, stats } from './uat/core/trades.mjs';
import { holidays as holidaysOf } from './uat/core/holidays.mjs';
import { dbStore } from './uat/core/dbstore.mjs';
import { localStore, saveEvents } from './uat/core/store.mjs';
import { exportBackup, importBackup } from './uat/core/backup.mjs';

const RULESET = 2, DATA = 'v3-2026-12-24';
const root = document.getElementById('uat-root');
const storage = (() => { try { return window.localStorage; } catch { return null; } })();
const chartSettings = loadSettings(storage, { space: 'log', level: 1, dev: '0.5-2', lengths: ['q'], sides: ['u', 'l'], ratio: 0.15, near: 0.5, counterGrey: true, brk: BREAK_DEFAULT, figs: FIG_DEFAULT, events: 3 });
chartSettings.early = false; // new accounts see a line from the day it was found; older ones keep the rule they were opened with
const LEN_TXT = { 5: '> 5 J', 1: '1–5 J', q: '3 M–1 J', s: '1–3 M' };
const DEVS = [['0', 'aus'], ['0.5-2', '−0,5 / +2'], ['1-4', '−1 / +4']], DEV = '0.5-2';
const LEVELS = ['eng', 'mittel', 'weit'], SPACES = [['log', 'logarithmisch'], ['lin', 'linear']];
// line rules { space, level, ratio, lengths, sides, near }: tolerance as a step (eng / mittel / weit = 2,5 / 5 / 10 % of
// the typical daily range), the value per market comes from its market file; lines exist for deviation −0.5/+2 only.
// A new account takes the rules from the chart settings and pins them.
const rulesOf = c => ({ space: c.space === 'lin' ? 'lin' : 'log', level: Math.max(0, Math.min(2, c.level ?? 1)), ratio: c.ratio ?? 0.15,
  lengths: [...(c.lengths ?? ['q'])], sides: [...(c.sides ?? ['u', 'l'])], near: c.near ?? 0.5, brk: ruleSpec('break', c.brk ?? BREAK_OLD), early: c.early ?? true });
const rulesText = r => `Linien ${SPACES.find(x => x[0] === r.space)[1]}, Toleranz ${LEVELS[r.level]} (je Markt ${['2,5', '5', '10'][r.level]} % der typischen Tagesspanne), ` +
  `Deviation −0,5 / +2, min_ratio ${num(r.ratio)}, ` +
  `Längen ${['5', '1', 'q', 's'].filter(l => r.lengths.includes(l)).map(l => LEN_TXT[l]).join(', ') || 'keine'}, ` +
  `Seiten ${r.sides.length === 2 ? 'beide' : r.sides[0] === 'u' ? 'Angebot' : 'Nachfrage'}, Nähe ${num(r.near)} Tagesspannen, Bruch: ${ruleText('break', r.brk)}${r.early ? ', Linien ab der dritten Berührung (alte Regel)' : ''}`;
// tolerance of a market under the rules, as text
const tolText = (mk, r) => { const t = mk?.tol?.[r.space]?.[r.level]; return t == null ? '–' : r.space === 'log' ? `${num(t, 3)} %` : `${t} Ticks`; };
const sameRules = (a, b) => JSON.stringify(rulesOf(a)) === JSON.stringify(rulesOf(b));
const MODE_TXT = { deadline: 'bis zur nächsten Kerze reduzieren, sonst wird zum nächsten Open glattgestellt',
  immediate: 'zum nächsten Open wird glattgestellt', warn: 'nur Warnung, es wird nichts erzwungen' };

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

// --- data: markets and their lines (with the chart's saved settings) ------------------------------------------
let store, anchorStore, serverOk = false, markets = [];
const marketName = sym => markets.find(m => m.sym === sym)?.name ?? sym;
const marketCache = new Map(), lineCache = new Map();
let eventData = null; // events.json, loaded once with the first account
const loadEventData = () => eventData ??= fetchJSON('events.json').catch(() => null);
async function loadMarket(sym) {
  if (!marketCache.has(sym)) marketCache.set(sym, fetchJSON(`market_${sym}.json`).then(m => ({ ...m, bars: m.bars.map(([d, o, h, l, c]) => ({ d, o, h, l, c })) })));
  return marketCache.get(sym);
}
// { set, raw }: the tolerance set of a market for a price space and step, and its decoded lines (null without file)
async function loadLines(sym, { space, level, brk, early }) {
  const key = `${sym}|${space}|${level}|${JSON.stringify(brk)}|${early}`;
  if (!lineCache.has(key)) lineCache.set(key, (async () => {
    const mk = await loadMarket(sym), tol = mk.tol?.[space]?.[level];
    if (tol == null) return null;
    const r = await fetch(`v3/lines_${sym}_${space}.txt`);
    if (!r.ok) return null;
    const file = await decodeTolerance(await r.text(), tol), set = file && applyBreaks(file, brk, { bars: mk.bars, tick: mk.tick, space, tol });
    return set ? { set, raw: decodeRows(set.l, { bars: mk.bars, tick: mk.tick, space, early }) } : null;
  })().catch(() => null));
  return lineCache.get(key);
}
// signal days of a market under the given rules (strong line near the price), over the whole history
async function signalsOf(sym, rules) {
  const mk = await loadMarket(sym), ls = await loadLines(sym, rules);
  if (!ls) return new Set();
  const days = signalDays(ls.set, { bars: mk.bars, tick: mk.tick, ratio: rules.ratio, near: rules.near, space: rules.space, early: rules.early, from: '1900-01-01', to: '2100-12-31' }).keys();
  return new Set([...days].filter(d => !lastCandles(mk.bars, mk.rolls, d))); // no signal when no entry is allowed
}

// account screen: no big heading, everything that is needed above the chart in few rows
function frameCompact(...kids) {
  root.replaceChildren(h('div', { class: 'wrap uat-compact' },
    serverOk ? null : h('p', { class: 'uat-note warn' }, 'Server-Speicher nicht verfügbar: Konten werden nur in diesem Browser gespeichert, der Anker liegt ebenfalls hier.'),
    ...kids));
}
function frame(...kids) {
  root.replaceChildren(h('div', { class: 'wrap' },
    h('header', {},
      h('div', { class: 'eyebrow' }, 'UAT · Papierhandel in Echtzeit'),
      h('div', { class: 'uat-top' }, h('h1', {}, 'Konten'), h('button', { class: 'chip', onclick: () => { location.hash = ''; location.reload(); } }, '← Chart'))),
    serverOk ? null : h('p', { class: 'uat-note warn' }, 'Server-Speicher nicht verfügbar: Konten werden nur in diesem Browser gespeichert, der Anker liegt ebenfalls hier.'),
    ...kids));
}

// --- list and new account -------------------------------------------------------------------------------------
async function showList(message) {
  const list = await listSessions(store);
  const cap = h('input', { type: 'number', id: 'uat-cap', min: 1000, step: 1000, value: 50000 });
  const status = h('p', { class: 'uat-note', role: 'status' }, message ?? '');
  const rules = rulesOf(chartSettings);
  const confirmBox = h('div', { class: 'uat-confirm', hidden: true },
    h('p', { class: 'help' }, h('b', {}, 'Linienregeln für dieses Konto'), ' (aus deinen Chart-Einstellungen): ', rulesText(rules),
      '. Damit werden die Signale gezogen; im Konto bleiben die Regeln fest, die Ansicht kannst du trotzdem umschalten.'),
    h('div', { class: 'chips' },
      h('button', { class: 'chip primary', onclick: async e => {
        e.target.disabled = true; status.textContent = 'Kurse und Linien werden geladen, Starttage verdeckt gezogen …';
        try { await newSession(+cap.value, rules, kind.value === 'practice'); } catch (err) { status.textContent = `Fehler: ${err.message}`; e.target.disabled = false; }
      } }, 'Mit diesen Regeln eröffnen'),
      h('button', { class: 'chip', onclick: () => { confirmBox.hidden = true; start.hidden = false; } }, 'Abbrechen')));
  const start = h('button', { class: 'chip primary', onclick: () => { start.hidden = true; confirmBox.hidden = false; } }, 'Konto eröffnen');
  const kind = h('select', { id: 'uat-kind' }, h('option', { value: 'real' }, 'Echtzeit: eine Kerze pro Handelstag'), h('option', { value: 'practice' }, 'Übung: nächste Kerze auf Knopfdruck'));
  const mkts = list => (list ?? []).map(m => m).join(' · ');
  frame(
    list.length ? h('div', { class: 'table-wrap' }, h('table', {},
      h('thead', {}, h('tr', {}, h('th', {}, 'Eröffnet'), h('th', {}, 'Märkte'), h('th', { class: 'num' }, 'Startkapital'), h('th', {}, ''))),
      h('tbody', {}, list.map(s => h('tr', {},
        h('td', {}, dmy(new Date(s.startedAt).toISOString().slice(0, 10)), s.practice ? h('small', {}, ' · Übung') : null),
        h('td', {}, mkts(s.markets ?? [s.market])), h('td', { class: 'num' }, usd(s.startCapital)),
        h('td', {}, h('div', { class: 'chips' }, h('button', { class: 'chip', onclick: () => showSession(s.id) }, 'Öffnen'), deleteButton(s, status)))))))) : h('p', { class: 'uat-note' }, 'Noch kein Konto.'),
    h('section', { class: 'panel uat-new' },
      h('h2', {}, 'Neues Konto'),
      h('label', { for: 'uat-cap' }, 'Startkapital (USD)'), cap,
      h('label', { for: 'uat-kind' }, 'Art'), kind,
      h('p', { class: 'help' }, 'Übungskonten haben kein Warten und keine Sperrzeit. Ihre Trades zählen nicht für die Entscheidung, live zu gehen.'),
      h('p', { class: 'help' }, `Märkte: ${DEFAULT_PARAMS.markets.map(s => `${marketName(s)} (${s})`).join(', ')}. Jeder Markt bekommt einen eigenen verdeckten Starttag (2015–2025), der für dich „heute“ ist. Mindestens ein Markt hat heute ein Signal, ein weiterer in den nächsten ${DEFAULT_PARAMS.signals.soonDays} Handelstagen. Das Kapital gilt für alle Märkte gemeinsam; fällt das Konto unter die Erhaltungsmargin (${num(DEFAULT_PARAMS.marginCall.maintenance * 100, 0)} % der Anfangsmargin), kommt ein Margin Call. Empfehlung: 50.000 $ oder der Betrag, mit dem du live gehen willst.`),
      start, confirmBox, status));
}

// delete with a question first: window.confirm where the frame shows it, else a second click on the same button
function deleteButton(s, status) {
  const when = dmy(new Date(s.startedAt).toISOString().slice(0, 10));
  let armed = false;
  const btn = h('button', { class: 'chip danger', onclick: async () => {
    if (!armed) {
      const t0 = Date.now();
      let ok = false;
      try { ok = window.confirm(`Konto vom ${when} endgültig löschen? Das lässt sich nicht rückgängig machen.`); } catch { ok = false; }
      // a confirm that returns at once without a dialog (blocked in the frame) falls back to the second click
      if (!ok && Date.now() - t0 < 50) { armed = true; btn.textContent = 'Wirklich löschen?'; return; }
      if (!ok) return;
    }
    btn.disabled = true;
    try { await deleteSession(store, anchorStore, s.id); await showList(`Konto vom ${when} gelöscht.`); }
    catch (e) { status.textContent = `Nicht gelöscht: ${e.message}`; btn.disabled = false; }
  } }, 'Löschen');
  return btn;
}

async function newSession(capital, rules, practice = false) {
  const syms = DEFAULT_PARAMS.markets;
  const inputs = await Promise.all(syms.map(async sym => {
    const mk = await loadMarket(sym);
    return { meta: { sym, tick: mk.tick, multiplier: mk.multiplier, marginPct: mk.margin_pct }, bars: mk.bars, signals: await signalsOf(sym, rules) };
  }));
  const id = Array.from(crypto.getRandomValues(new Uint8Array(6)), b => b.toString(36).padStart(2, '0')).join('').slice(0, 10);
  const rng = () => crypto.getRandomValues(new Uint32Array(1))[0] / 2 ** 32;
  const ev = await startSession({ id, markets: inputs, rng, now: new Date(), startCapital: capital, ruleset: RULESET, data: DATA, params: { lines: rules, ...(practice ? { practice: true } : {}) } });
  await saveSession(store, anchorStore, ev);
  await showSession(id);
}

// --- account screen -------------------------------------------------------------------------------------------
let timer = null;
async function showSession(id) {
  clearInterval(timer);
  let { events, notice } = await openSession(store, anchorStore, id);
  const start = upcast(events[0]).data, syms = start.legs.map(l => l.market);
  const mks = Object.fromEntries(await Promise.all(syms.map(async s => [s, await loadMarket(s)])));
  const evData = await loadEventData(), evs = Object.fromEntries(syms.map(s => [s, eventLayer(evData, s, mks[s].bars)]));
  let evMin = cleanLevel(chartSettings.events); // scheduled releases shown from this level on (view only)
  const mkMap = Object.fromEntries(syms.map(s => [s, { bars: mks[s].bars, rolls: mks[s].rolls }]));
  // practice accounts have their own clock (last candle), real-time accounts the real one
  const practice = !!start.params?.practice, clock = () => sessionNow(events);
  let hs = [];
  const loadHolidays = () => { hs = holidaysOf(start.holidays ?? ['DE'], +events[0].ts.slice(0, 4), clock().getUTCFullYear() + 1); };
  loadHolidays();
  const isLocked = () => !practice && lockedAt(new Date(), { holidays: hs });
  // write only what is not stored yet (after a failed write the next one catches up); actions that append events run
  // one after the other, so that two clicks never build on the same last event
  let saved = events.length, queue = Promise.resolve();
  const persist = async ev => { events = ev; await saveSession(store, anchorStore, ev, { from: saved }); saved = ev.length; };
  const serial = fn => (queue = queue.then(fn, fn));
  let look = 0, stepping = false; // candles looked back from today (0 = today; trading only there)
  const mode = start.params?.marginCall?.mode ?? 'deadline';
  // the account's pinned rules (older accounts: the chart settings); the view starts with them and may deviate
  const acct = rulesOf(start.params?.lines ?? { ...chartSettings, early: true }), vr = rulesOf(acct);
  let cur = syms[0], lines = null, marking = false;
  const pins = new Set();
  let counterGrey = chartSettings.counterGrey !== false;
  let figs = cleanFigs(chartSettings.figs), focus = null; // chart figures: view only; focus = candle under the mouse
  const layers = Object.fromEntries(syms.map(s => [s, figureLayer(mks[s].bars, mks[s].tick)]));
  const figOpt = () => ({ ratio: vr.ratio, near: vr.near, last: bars().length - 1 }), figsOf = i => { layers[cur].setLines(lines, figOpt()); return layers[cur].day(i, figs, figOpt()); };
  const figNote = h('p', { class: 'note' });
  let span = 250, back = 0; // visible bars, bars between the right edge and today (negative: free space after today)
  let yOff = 0; // vertical shift of the price window, in visible price ranges (dragging up shows higher prices)

  const canvas = h('canvas', { class: 'uat-cv', role: 'img', 'aria-label': 'Kerzenchart bis heute mit Swaplines' });
  const tip = h('div', { class: 'tip', hidden: true });
  const info = h('div', { class: 'uat-info' }), banner = h('div', { class: 'uat-banners' }), log = h('ol', { class: 'uat-log' });
  const legChips = h('div', { class: 'chips', role: 'group', 'aria-label': 'Markt' });
  const spans = [[63, '3 M'], [125, '6 M'], [250, '1 J'], [500, '2 J']];
  const spanChips = h('div', { class: 'chips' }, spans.map(([n, t]) => h('button', { class: 'chip', 'aria-pressed': String(n === span), onclick: e => {
    span = n; back = -Math.round(n * 0.15); yOff = 0; spanChips.querySelectorAll('.chip').forEach(c => c.setAttribute('aria-pressed', String(c === e.target))); render();
  } }, t)));
  const dayChips = h('div', { class: 'chips' }), dayNote = h('span', { class: 'uat-note', role: 'status' });
  const backupNote = h('p', { class: 'uat-note', role: 'status' });
  const fileIn = h('input', { type: 'file', accept: '.swb,.txt', hidden: true, onchange: async () => {
    try {
      const text = await fileIn.files[0].text(), r = await importBackup(text, anchorStore);
      if (r.events[0].session !== id) throw new Error('Sicherung gehört zu einem anderen Konto');
      await saveEvents(store, r.events);
      backupNote.textContent = r.notice ? `Eingespielt. Hinweis: ${r.notice}` : 'Eingespielt.';
      events = r.events; saved = events.length; look = 0; loadHolidays(); await tick(true);
    } catch (e) { backupNote.textContent = `Nicht eingespielt: ${e.message}`; }
    fileIn.value = '';
  } });
  // view controls as in the chart: lengths, sides, tolerance, deviation, min_ratio, marking
  const chip = (label, pressed, onclick, attrs = {}) => h('button', { class: 'chip', 'aria-pressed': String(pressed), onclick, ...attrs }, label);
  const tolOut = h('output', {}), ratioOut = h('output', {});
  const tolIn = h('input', { type: 'range', min: 0, max: 2, step: 1, value: vr.level, 'aria-label': 'Toleranz (eng / mittel / weit)',
    oninput: () => { vr.level = +tolIn.value; reloadLines(); } });
  const ratioIn = h('input', { type: 'range', min: 0, max: 0.5, step: 0.01, value: vr.ratio, 'aria-label': 'min_ratio',
    oninput: () => { vr.ratio = +ratioIn.value; render(); } });
  const controls = h('div', { class: 'uat-controls' });
  const rulesNote = h('p', { class: 'note' });
  function renderControls() {
    const toggle = (list, x) => list.includes(x) ? list.filter(y => y !== x) : [...list, x];
    tolOut.textContent = `${LEVELS[vr.level]}: ${tolText(mks[cur], vr)}`; ratioOut.textContent = num(vr.ratio);
    tolIn.value = vr.level; ratioIn.value = vr.ratio;
    controls.replaceChildren(
      h('div', { class: 'group' }, h('span', {}, 'Länge'), ...[['5', '> 5 J'], ['1', '1–5 J'], ['q', '3 M–1 J'], ['s', '1–3 M']].map(([l, t]) =>
        chip(t, vr.lengths.includes(l), () => { vr.lengths = toggle(vr.lengths, l); render(); }))),
      h('div', { class: 'group' }, h('span', {}, 'Seite'),
        chip(h('span', {}, h('i', { class: 'sw', style: 'color:var(--supply)' }), 'Angebot'), vr.sides.includes('u'), () => { vr.sides = toggle(vr.sides, 'u'); render(); }),
        chip(h('span', {}, h('i', { class: 'sw', style: 'color:var(--demand)' }), 'Nachfrage'), vr.sides.includes('l'), () => { vr.sides = toggle(vr.sides, 'l'); render(); }),
        chip('Gegenlinien grau', counterGrey, () => { counterGrey = !counterGrey; render(); },
          { title: 'Steigende Widerstände und fallende Unterstützungen grau und blass zeichnen; Signale geben nur fallende Widerstände und steigende Unterstützungen' })),
      h('div', { class: 'group ratio' }, h('span', {}, 'Toleranz'), tolIn, tolOut),
      h('div', { class: 'group' }, h('span', {}, 'Linien'), ...SPACES.map(([sp, t]) => chip(t, vr.space === sp, () => { vr.space = sp; reloadLines(); }))),
      h('div', { class: 'group' }, h('span', {}, 'Bruch'), ...rulesFor('break').map(r => chip(r.label, vr.brk.id === r.id, () => {
        vr.brk = ruleSpec('break', acct.brk.id === r.id ? acct.brk : chartSettings.brk.id === r.id ? chartSettings.brk : { id: r.id }); reloadLines(); }, { title: ruleText('break', { id: r.id }) }))),
      h('div', { class: 'group' }, h('span', {}, 'Figuren'), ...figChips(figs).map(([, t, on, next, title]) => chip(t, on, () => { figs = next; render(); }, { title }))),
      ...(evData ? [h('div', { class: 'group' }, h('span', {}, 'Termine'), ...evChips(evMin).map(([n, t, on]) => chip(t, on, () => { evMin = n; render(); })))] : []),
      h('div', { class: 'group' }, h('span', {}, 'Deviation'), ...DEVS.map(([d, t]) => chip(t, d === DEV, () => {},
        d === DEV ? {} : { disabled: true, title: 'Für diese Deviation sind keine Linien gerechnet' }))),
      h('div', { class: 'group ratio' }, h('span', {}, 'min_ratio'), ratioIn, ratioOut),
      h('div', { class: 'group' }, chip('Markieren', marking, () => { marking = !marking; render(); }),
        pins.size ? chip('Markierungen aufheben', false, () => { pins.clear(); render(); }) : null,
        sameRules(vr, acct) ? null : chip('Regeln des Kontos', false, () => { Object.assign(vr, rulesOf(acct)); reloadLines(); })));
    rulesNote.textContent = `Regeln des Kontos: ${rulesText(acct)}.` + (sameRules(vr, acct) ? '' : ' Die Ansicht weicht davon ab.');
  }

  async function select(sym) { cur = sym; await reloadLines(); }
  
  // --- order ticket and standing orders of the current market ---
  const TYPE_TXT = { market: 'Market', limit: 'Limit', stop: 'Stop', stopLimit: 'Stop-Limit', line: 'Swapline-Order', oco: 'Ausstieg OCO (Ziel + Stop)' };
  // no "until cancelled": every order ends with its contract at the latest
  const VALID = [['1', 'nur nächste Kerze'], ['5', '5 Handelstage'], ['10', '10 Handelstage'], ['20', '20 Handelstage'], ['contract', 'bis Kontraktende']];
  const f = {
    side: h('select', { 'aria-label': 'Seite' }, h('option', { value: 'buy' }, 'Kauf'), h('option', { value: 'sell' }, 'Verkauf')),
    type: h('select', { 'aria-label': 'Ordertyp' }, Object.entries(TYPE_TXT).map(([k, t]) => h('option', { value: k }, t))),
    qty: h('input', { type: 'number', min: 0.01, step: 0.01, value: 1, 'aria-label': 'Menge in Kontrakten' }),
    price: h('input', { type: 'number', step: 'any', 'aria-label': 'Preis' }),
    limit: h('input', { type: 'number', step: 'any', 'aria-label': 'Limit' }),
    target: h('input', { type: 'number', step: 'any', 'aria-label': 'Ziel' }),
    stop: h('input', { type: 'number', step: 'any', 'aria-label': 'Stop' }),
    offset: h('input', { type: 'number', step: 1, value: 0, 'aria-label': 'Abstand zur Linie in Ticks' }),
    valid: h('select', { 'aria-label': 'Gültigkeit' }, VALID.map(([k, t]) => h('option', { value: k, selected: k === '10' }, t))),
    role: h('select', { 'aria-label': 'Rolle' }, h('option', { value: 'entry' }, 'Einstieg'), h('option', { value: 'exit' }, 'Ausstieg')),
    protect: h('input', { type: 'number', step: 'any', 'aria-label': 'Schutz-Stop' }),
  };
  const RISK_PCT = 1;
  const sizeOut = h('span', {}), sizeBtn = h('button', { class: 'chip', type: 'button', onclick: () => { const r = sizing(); if (r?.qty) { f.qty.value = r.qty; updateSize(); } } }, 'übernehmen');
  const sizeRow = h('p', { class: 'help uat-size' }, sizeOut, ' ', sizeBtn);
  const multOf = sym => upcast(events[0]).data.legs.find(l => l.market === sym)?.multiplier ?? 1;
  // size for RISK_PCT % of the cash (without open profits): entry = price field, for market / line orders the last close
  const sizing = () => {
    if (!view || f.type.value === 'oco' || f.role.value !== 'entry') return null;
    const stop = +f.protect.value, entry = +f.price.value || view.legs.find(l => l.market === cur).bars.at(-1).c;
    if (!(stop > 0) || !(entry > 0)) return null;
    return riskSize({ cash: view.cash, pct: RISK_PCT, entry, stop, multiplier: multOf(cur), factor: view.legs.find(l => l.market === cur).factor ?? 1 });
  };
  function updateSize() {
    const r = sizing();
    sizeRow.hidden = f.type.value === 'oco' || f.role.value !== 'entry';
    sizeBtn.hidden = !r?.qty;
    sizeOut.textContent = !r ? `Schutz-Stop eintragen: das Ticket rechnet die Menge für ${RISK_PCT} % Risiko vor.`
      : `${RISK_PCT} % von ${usd(view.cash)} = ${usd(r.budget)} · Risiko je Kontrakt ${usd(r.perContract)} → ${num(r.qty)} Kontrakte` +
        (r.qty && Math.abs(+f.qty.value - r.qty) > 1e-9 ? ` (eingetragen ${num(+f.qty.value)}: Abweichung wird protokolliert)` : '');
  }
  const lab = (t, el) => h('label', {}, h('span', {}, t), el);
  const rows = { price: lab('Preis', f.price), limit: lab('Limit', f.limit), target: lab('Ziel', f.target), stop: lab('Stop', f.stop), offset: lab('Abstand (Ticks)', f.offset), protect: lab('Schutz-Stop', f.protect) };
  const statsBody = h('div', {});
  const statsPanel = h('section', { class: 'panel' }, h('h2', {}, 'Auswertung in R (Van Tharp)'), statsBody);
  const orderNote = h('p', { class: 'uat-note', role: 'status' }), orderList = h('div', { class: 'uat-orders' });
  const send = h('button', { class: 'chip primary', onclick: () => serial(submit) }, 'Order aufgeben');
  // no entry in the last candles of a contract (orders.mjs); exits stay possible
  const gateRow = h('p', { class: 'uat-note gm', role: 'status', hidden: true });
  function updateGate() {
    const leg = view?.legs.find(l => l.market === cur), entry = f.type.value !== 'oco' && f.role.value === 'entry', shut = !!leg?.entryClosed, left = leg?.contractLeft;
    gateRow.hidden = !shut || look > 0;
    if (shut) gateRow.textContent = `Kein Einstieg: Der Kontrakt endet ${left === 1 ? 'mit der nächsten Kerze' : `in ${left} Handelstagen`}. Danach geht es im neuen Kontrakt weiter. Ausstiege sind möglich.`;
    send.disabled = isLocked() || look > 0 || (entry && shut);
    f.valid.querySelector('option[value="contract"]').textContent = left == null ? 'bis Kontraktende'
      : entry ? `bis ${EXIT_DAYS} Tage vor Kontraktende${shut ? '' : ` (noch ${left - EXIT_DAYS})`}` : `bis Kontraktende (noch ${left} Handelstage)`;
  }
  const evRow = h('p', { class: 'uat-note gm', role: 'status', hidden: true });
  const orderPanel = h('section', { class: 'panel' }, h('h2', {}, 'Orders'),
    h('div', { class: 'uat-ticket' }, lab('Seite', f.side), lab('Typ', f.type), lab('Menge', f.qty), ...Object.values(rows), lab('Gültig', f.valid), lab('Rolle', f.role), send),
    sizeRow, gateRow, evRow, orderNote, orderList);
  const showFields = () => {
    const t = f.type.value;
    rows.price.hidden = !['limit', 'stop', 'stopLimit'].includes(t);
    rows.limit.hidden = t !== 'stopLimit';
    rows.target.hidden = rows.stop.hidden = t !== 'oco';
    rows.offset.hidden = t !== 'line';
    f.side.disabled = t === 'oco'; f.role.disabled = t === 'oco';
    rows.protect.hidden = t === 'oco' || f.role.value !== 'entry';
    updateSize(); updateGate();
  };
  f.type.addEventListener('change', showFields); f.role.addEventListener('change', showFields);
  for (const k of ['price', 'protect', 'qty']) f[k].addEventListener('input', updateSize);
  const pinnedLine = () => {
    const keys = [...pins];
    if (keys.length !== 1) throw new Error('Für eine Swapline-Order genau eine Linie markieren (Knopf „Markieren“, dann Linie anklicken)');
    const sg = geo?.segs.find(x => x.key === keys[0]);
    if (!sg) throw new Error('Die markierte Linie ist im Ausschnitt nicht zu sehen');
    return sg.line;
  };
  async function submit() {
    orderNote.textContent = '';
    try {
      onlyToday();
      await tick();
      const now = clock(), st = await replay(events), t = f.type.value, qty = +f.qty.value;
      const base = { market: cur, qty, validity: { days: f.valid.value === 'contract' ? null : +f.valid.value } };
      const id = () => 'o' + Date.now().toString(36) + Math.floor(Math.random() * 1e4).toString(36);
      let list;
      if (t === 'oco') {
        // exit for the open position: target (limit) and stop in one OCO group, side against the position
        const pos = st.legs[cur].position.qty;
        if (!pos) throw new Error('Keine Position in diesem Markt, die ein OCO-Ausstieg schließen könnte');
        const side = pos > 0 ? 'sell' : 'buy', g = id();
        list = [{ ...base, id: id(), side, type: 'limit', price: +f.target.value, role: 'exit', oco: g },
                { ...base, id: id() + 's', side, type: 'stop', price: +f.stop.value, role: 'exit', oco: g }];
      } else {
        const o = { ...base, id: id(), side: f.side.value, type: t, role: f.role.value };
        if (o.role === 'entry') {
          if (f.protect.value !== '') o.protect = +f.protect.value;
          const r = sizing();
          if (r) o.sizing = { pct: RISK_PCT, suggested: r.qty };
        }
        if (['limit', 'stop', 'stopLimit'].includes(t)) o.price = +f.price.value;
        if (t === 'stopLimit') o.limit = +f.limit.value;
        if (t === 'line') { o.line = pinnedLine(); o.offset = +f.offset.value || 0; }
        list = [o];
      }
      let ev = events;
      for (const o of list) ev = [...ev, await placeOrder(ev, await replay(ev), { order: o, now, holidays: hs, ...mkMap[o.market] })];
      await persist(ev);
      orderNote.textContent = list.length > 1 ? 'OCO-Ausstieg aufgegeben.' : 'Order aufgegeben.';
      await tick(true);
    } catch (e) { orderNote.textContent = `Nicht aufgegeben: ${e.message}`; }
  }
  const onlyToday = () => { if (look) throw new Error('Gehandelt wird nur heute (Knopf „Heute“)'); };
  async function modify(oid, price) {
    try {
      onlyToday();
      if (!(price > 0)) throw new Error('Preis fehlt');
      const ev = [...events, await modifyOrder(events, await replay(events), { id: oid, changes: { price }, now: clock(), holidays: hs })];
      await persist(ev); orderNote.textContent = 'Order geändert.'; await tick(true);
    } catch (e) { orderNote.textContent = `Nicht geändert: ${e.message}`; }
  }
  async function cancel(oid) {
    try {
      onlyToday();
      const ev = [...events, await cancelOrder(events, await replay(events), { id: oid, now: clock(), holidays: hs })];
      await persist(ev); await tick(true);
    } catch (e) { orderNote.textContent = `Nicht gelöscht: ${e.message}`; }
  }
  async function roll(market, on) {
    try {
      onlyToday();
      await persist([...events, await planRoll(events, await replay(events), { market, on, now: clock(), holidays: hs })]); await tick(true);
    } catch (e) { orderNote.textContent = `Nicht gerollt: ${e.message}`; }
  }
  // stop rule of the automatic exit: a choice only when there is more than one, its parameters as number fields
  const exitSpec = { ...(start.params?.exits?.rule ?? STOP_DEFAULT) }, exitBox = h('span', { class: 'uat-rule' });
  const drawExitBox = () => exitBox.replaceChildren(...[
    rulesFor('stop').length > 1 ? h('select', { class: 'uat-px', 'aria-label': 'Stop-Regel', onchange: e => { for (const k in exitSpec) delete exitSpec[k]; Object.assign(exitSpec, ruleSpec('stop', { id: e.target.value })); drawExitBox(); } },
      rulesFor('stop').map(r => h('option', { value: r.id, selected: r.id === exitSpec.id }, r.label))) : null,
    ...Object.entries(rulesFor('stop').find(r => r.id === exitSpec.id).params).map(([k, p]) => h('label', {}, ` ${p.label} `,
      h('input', { type: 'number', class: 'uat-px', min: p.min, step: p.step, value: exitSpec[k], onchange: e => { exitSpec[k] = ruleSpec('stop', { ...exitSpec, [k]: e.target.value === '' ? NaN : +e.target.value })[k]; e.target.value = exitSpec[k]; render(); } })))].filter(Boolean));
  drawExitBox();
  async function autoExit(on) {
    try {
      onlyToday();
      await persist([...events, ...await setAutoExit(events, await replay(events), { market: cur, on, rule: exitSpec, ...mkMap[cur], now: clock(), holidays: hs })]);
      orderNote.textContent = on ? 'Auto-Ausstieg an: Der Stop folgt jeder Kerze.' : 'Auto-Ausstieg aus: Der Stop bleibt, wo er ist.'; await tick(true);
    } catch (e) { orderNote.textContent = `Nicht geändert: ${e.message}`; }
  }
  const orderText = o => `${o.side === 'buy' ? 'Kauf' : 'Verkauf'} ${num(o.qty)} ${TYPE_TXT[o.type] ?? o.type}` +
    (o.price != null && o.type !== 'market' ? ` ${num(o.price, mks[o.market].dec ?? 2)}` : '') + (o.type === 'stopLimit' ? ` Limit ${num(o.limit, mks[o.market].dec ?? 2)}` : '') +
    (o.triggered ? ' (ausgelöst)' : '') + (o.oco ? ' · OCO' : '') + (o.parent ? ' · Schutz-Stop' : o.role === 'exit' ? ' · Ausstieg' : ' · Einstieg') +
    (o.protect != null ? ` · Schutz-Stop ${num(o.protect, mks[o.market].dec ?? 2)}` : '') +
    (o.expires == null ? ' · bis Kontraktende' : '');
  function renderOrders(v) {
    const off = v.locked || look > 0;
    updateGate();
    // the next candle carries an important release: a hint only, trading stays possible
    const big = evs[cur].ahead(v.legs.find(l => l.market === cur).bars.length - 1, 3, 1);
    evRow.hidden = !big.length || look > 0 || v.legs.find(l => l.market === cur).entryClosed;
    evRow.textContent = `Achtung: Morgen kommt ${big.map(e => e.name).join(' und ')}. Die Order trifft auf die Kerze dieses Termins.`;
    const mine = v.orders.filter(o => o.market === cur), other = v.orders.length - mine.length;
    if (!f.price.value) { const c = view.legs.find(l => l.market === cur).bars.at(-1).c; for (const k of ['price', 'limit', 'target', 'stop']) f[k].placeholder = num(c, mks[cur].dec ?? 2); }
    const leg = v.legs.find(l => l.market === cur), auto = leg.autoExit;
    orderList.replaceChildren(...[
      leg.position.qty ? h('p', { class: 'help' }, h('button', { class: 'chip', 'aria-pressed': String(!!auto), disabled: off || auto === 'contract', onclick: () => serial(() => autoExit(!auto)) }, `Auto-Ausstieg (${ruleText('stop', auto ? leg.exitRule : exitSpec)})`), ' ', auto ? null : exitBox, ' ',
        auto === 'contract' ? 'läuft, weil der Kontrakt endet. Mit „Rollen“ oben geht der Stop zurück an seinen alten Platz.'
          : 'zieht den Stop nach jeder Kerze nach, zurück geht er nie.') : null,
      mine.length ? h('ul', {}, mine.map(o => {
        const pin = ['limit', 'stop', 'stopLimit'].includes(o.type) ? h('input', { type: 'number', step: 'any', value: o.price, 'aria-label': 'neuer Preis', class: 'uat-px' }) : null;
        return h('li', {}, orderText(o), ' ', pin, pin ? h('button', { class: 'chip', disabled: off, onclick: () => { const px = +pin.value; serial(() => modify(o.id, px)); } }, 'Preis ändern') : null, ' ',
          h('button', { class: 'chip', disabled: off, onclick: () => serial(() => cancel(o.id)) }, 'Löschen'));
      })) : h('p', { class: 'help' }, `Keine offenen Orders in ${marketName(cur)}.`),
      other ? h('p', { class: 'help' }, `${other} weitere offene Order(s) in anderen Märkten.`) : null,
      look ? h('p', { class: 'help' }, 'Du schaust zurück. Gehandelt wird nur heute (Knopf „Heute“).') : null,
      v.locked ? h('p', { class: 'help' }, 'Ordereingabe gesperrt bis 22:30 (US-Sitzung).') : null].filter(Boolean));
  }
  // lines of the current market for the view's tolerance and deviation
  async function reloadLines() {
    const lineKey = () => `${vr.space}|${vr.level}|${JSON.stringify(vr.brk)}`;
    const sym = cur, key = lineKey();
    lines = null; render();
    const ls = await loadLines(sym, vr);
    if (cur === sym && lineKey() === key) { lines = ls?.raw ?? null; render(); }
  }

  frameCompact(
    h('div', { class: 'uat-top' }, h('button', { class: 'chip', onclick: () => { clearInterval(timer); showList(); } }, '← Konten'),
      h('h2', {}, `Konto vom ${dmy(new Date(events[0].ts).toISOString().slice(0, 10))}` + (practice ? ' · Übung' : '')), info,
      h('button', { class: 'chip', onclick: () => { location.hash = ''; location.reload(); } }, '← Chart')),
    notice ? h('p', { class: 'uat-note warn' }, notice) : null,
    banner, h('div', { class: 'uat-row' }, legChips, spanChips), h('div', { class: 'uat-row' }, dayChips), controls,
    h('div', { class: 'chart' }, canvas, tip, h('div', { class: 'zoombtns' },
      h('button', { 'aria-label': 'Herauszoomen', onclick: () => zoom(1.25) }, '−'), h('button', { 'aria-label': 'Hineinzoomen', onclick: () => zoom(0.8) }, '+'))),
    h('p', { class: 'note' }, 'Mausrad oder + / − zoomt, Ziehen verschiebt waagerecht (heute bis zur Mitte, rechts davon der weitere Verlauf der Linien) und senkrecht, Doppelklick setzt zurück, die Umschalttaste blendet den Infokasten aus, solange du sie hältst. Mit „Markieren“ hebt ein Klick auf eine Linie sie hervor, ein zweiter nimmt es zurück.'),
    figNote, rulesNote,
    orderPanel, statsPanel,
    h('section', { class: 'panel' }, h('h2', {}, 'Sicherung'),
      h('div', { class: 'chips' },
        h('button', { class: 'chip', onclick: async () => {
          const dl = await withTimeout(window.claude?.use?.('downloads') ?? Promise.resolve(null), 5000);
          if (!dl) { backupNote.textContent = 'Herunterladen ist hier nicht verfügbar.'; return; }
          try { await dl.save({ filename: `uat_konto_${id}.swb`, data: await exportBackup(events) }); backupNote.textContent = 'Sicherung gespeichert.'; }
          catch (e) { backupNote.textContent = e.code === 'declined' ? 'Abgebrochen.' : `Nicht gespeichert: ${e.message}`; }
        } }, 'Sicherung herunterladen'),
        h('button', { class: 'chip', onclick: () => fileIn.click() }, 'Sicherung einspielen'), fileIn),
      backupNote),
    h('details', { class: 'help' }, h('summary', {}, 'Protokoll'), log));

  let view = null, lastState = null;
  function renderStats() {
    const ts = trades(events), st = stats(ts), r = x => x == null ? '–' : `${x >= 0 ? '+' : ''}${num(x)} R`;
    const kv = (k, val, cls) => h('div', {}, h('dt', {}, k), h('dd', { class: cls }, val));
    const viol = ts.reduce((a, t) => a + t.violations.length, 0);
    statsBody.replaceChildren(...[
      h('dl', { class: 'uat-kv' },
        kv('Trades', `${st.n} abgeschlossen` + (st.openTrades ? ` · ${st.openTrades} offen` : '') + (st.unknownR ? ` · ${st.unknownR} ohne R` : '')),
        kv('Erwartungswert', r(st.expectancy)),
        kv('SQN', st.sqn == null ? '–' : num(st.sqn), st.sqn != null && st.n >= 100 ? (st.sqn >= 2.5 ? 'open' : 'locked') : null),
        kv('Trefferquote', st.winRate == null ? '–' : `${num(st.winRate * 100, 0)} %`),
        kv('⌀ Gewinn / ⌀ Verlust', `${r(st.avgWin)} / ${r(st.avgLoss)}`),
        kv('Summe', r(st.n ? st.sumR : null)),
        kv('Größter Drawdown', st.n ? `${num(st.maxDD)} R` : '–'),
        kv('Regelverstöße', String(viol), viol ? 'locked' : null)),
      practice ? h('p', { class: 'help' }, h('b', {}, 'Übungskonto: '), 'zählt nicht für die Entscheidung, live zu gehen.') : null,
      h('p', { class: 'help' }, `Ziel fürs Live-Gehen: SQN ≥ 2,5 nach 100 Trades. Stand: ${st.n} von 100 Trades. ` +
        '1 R = Abstand Einstieg–Schutz-Stop in Dollar, fest ab dem Einstieg; Ergebnis nach Gebühren.'),
      st.n ? histogram(st.rs) : null,
      ts.length ? h('table', { class: 'uat-trades' }, h('thead', {}, h('tr', {}, ...['Markt', 'Seite', 'eröffnet', 'Ergebnis', 'R', 'Hinweis'].map(x => h('th', {}, x)))),
        h('tbody', {}, ts.slice(-20).reverse().map(t => h('tr', {},
          h('td', {}, marketName(t.market)), h('td', {}, t.side), h('td', {}, berlinTime(new Date(t.opened))),
          h('td', { class: 'num' }, t.open ? 'offen' : usd(t.pnl - t.fees)), h('td', { class: 'num' }, t.open ? '–' : r(t.r)),
          h('td', {}, [...t.violations.map(x => x.kind), t.rolls ? `${t.rolls}× gerollt` : null, t.exits.at(-1)?.reason === 'Kontraktende' ? 'nicht gerollt' : null].filter(Boolean).join(', ')))))) : h('p', { class: 'help' }, 'Noch keine Trades.')].filter(Boolean));
  }
  // R multiples as bars per bucket: losses red, wins green
  function histogram(rs) {
    const B = [[-Infinity, -2, '< −2'], [-2, -1, '−2…−1'], [-1, 0, '−1…0'], [0, 1, '0…1'], [1, 2, '1…2'], [2, 3, '2…3'], [3, 5, '3…5'], [5, Infinity, '> 5']];
    const cnt = B.map(([a, b]) => rs.filter(x => x > a && x <= b).length), mx = Math.max(1, ...cnt), W = 320, H = 120, bw = W / B.length;
    const ns = 'http://www.w3.org/2000/svg', el = (t, a) => { const e = document.createElementNS(ns, t); for (const k in a) e.setAttribute(k, a[k]); return e; };
    const svg = el('svg', { viewBox: `0 0 ${W} ${H + 18}`, class: 'uat-hist', role: 'img', 'aria-label': 'Verteilung der R-Vielfachen' });
    B.forEach(([a, , t], k) => {
      const hh = cnt[k] / mx * (H - 14);
      svg.append(el('rect', { x: k * bw + 3, y: H - hh, width: bw - 6, height: hh, fill: a < 0 ? 'var(--bear)' : 'var(--bull)', opacity: 0.8 }));
      const lab = el('text', { x: k * bw + bw / 2, y: H + 13, 'text-anchor': 'middle', 'font-size': 9, fill: 'currentColor' }); lab.textContent = t; svg.append(lab);
      if (cnt[k]) { const c = el('text', { x: k * bw + bw / 2, y: H - hh - 3, 'text-anchor': 'middle', 'font-size': 9, fill: 'currentColor' }); c.textContent = cnt[k]; svg.append(c); }
    });
    return svg;
  }
  async function tick(force = false) {
    const next = await sync(events, { markets: mkMap, now: clock() });
    if (next.length !== events.length) await persist(next);
    else if (!force && view) { render(); return; }
    lastState = await replay(events);
    view = sessionView(lastState, { markets: mkMap, events, now: clock() });
    render();
  }
  // practice: the next candle of all markets; what happened (fills, stops, margin) shows up below the buttons
  async function nextCandle() {
    if (stepping || look || view.ended) return;
    stepping = true; renderDays();
    try {
      const from = events.length, next = await step(events, { markets: mkMap });
      await persist(next); loadHolidays();
      dayNote.textContent = events.slice(from).filter(e => e.type === 'fill' || e.type === 'position.roll' || e.type.startsWith('margin.')).map(eventText).join(' · ');
      await tick(true);
    } catch (e) { dayNote.textContent = `Keine neue Kerze: ${e.message}`; }
    stepping = false; renderDays();
  }
  // look back candle by candle: chart and lines as they were known on that day, trading only today
  const lookMax = () => Math.max(0, view.legs.find(l => l.market === cur).bars.length - 64);
  const setLook = n => { look = Math.max(0, Math.min(lookMax(), n)); tip.hidden = true; render(); };
  function renderDays() {
    dayChips.replaceChildren(
      h('button', { class: 'chip', title: 'Pfeil links', disabled: look >= lookMax(), onclick: () => setLook(look + 1) }, '−1 Tag'),
      h('button', { class: 'chip', title: 'Pfeil rechts', disabled: !look, onclick: () => setLook(look - 1) }, '+1 Tag'),
      h('button', { class: 'chip', disabled: !look, onclick: () => setLook(0) }, 'Heute'),
      ...(practice ? [h('button', { class: 'chip primary', disabled: look > 0 || stepping || view.ended, onclick: () => serial(nextCandle) }, 'Nächste Kerze →')] : []),
      h('span', { class: 'uat-note' }, look ? `Rückblick: ${dmy(bars().at(-1).d)}, ${look} ${look === 1 ? 'Kerze' : 'Kerzen'} vor heute` : ''), dayNote);
  }
  function render() {
    // the lock window changes with the clock, not with events: recompute it on every render
    look = Math.min(look, lookMax());
    const now = clock(), v = { ...view, locked: isLocked() }, nr = nextRollover(now, { holidays: hs }), mins = Math.max(0, Math.round((nr - now) / 60000));
    const kv = (k, val, cls) => h('div', {}, h('dt', {}, k), h('dd', { class: cls }, val));
    info.replaceChildren(h('dl', { class: 'uat-kv' },
      kv('Heute', dmy(v.today)),
      kv('Konto', `${usd(v.equity)} (Start ${usd(v.startCapital)})`),
      kv('Margin', `${usd(v.margin.initial)} gebunden · ${usd(v.margin.free)} frei`, v.margin.free < 0 ? 'locked' : null),
      practice ? null : kv('Ordereingabe', v.locked ? 'gesperrt bis 22:30 (US-Sitzung)' : 'frei', v.locked ? 'locked' : 'open'),
      kv('Nächste Kerze', v.ended ? 'keine mehr – die Daten sind zu Ende' : practice ? 'auf Knopfdruck' : `${berlinTime(nr)} (in ${Math.floor(mins / 60)} h ${mins % 60} min)`)));
    const notes = [];
    if (v.marginCall) notes.push(h('p', { class: 'uat-note gm call' }, h('b', {}, 'Margin Call: '),
      `Konto ${usd(v.marginCall.equity)} unter der Erhaltungsmargin von ${usd(v.marginCall.maintenance)} – ${MODE_TXT[mode] ?? MODE_TXT.deadline}.`));
    for (const l of v.legs) if (l.pauseIn != null) notes.push(h('p', { class: 'uat-note gm' }, h('b', {}, `Spielleiter (${marketName(l.market)}): `),
      l.pauseIn === 1 ? 'Mit der nächsten Kerze beginnt die Feiertagspause (Weihnachten bis Neujahr).' : `In ${l.pauseIn} Handelstagen beginnt die Feiertagspause (Weihnachten bis Neujahr).`,
      ' Vorher werden die Einstiegsorders dieses Marktes gelöscht; Ausstiege und Stops bleiben stehen. Die Pause läuft ohne Zeitverlust durch.'));
    for (const l of v.legs) if (l.rollIn != null) {
      const when = l.rollIn === 1 ? 'mit der nächsten Kerze' : `in ${l.rollIn} Handelstagen`;
      notes.push(h('p', { class: `uat-note gm${l.rollPlanned ? '' : ' call'}` }, h('b', {}, `Spielleiter (${marketName(l.market)}): `),
        l.rollPlanned ? `Der Kontrakt endet ${when}. Deine Position wird dann gerollt, der Schutz-Stop geht mit. `
          : `Der Kontrakt endet ${when}. Rollst du nicht, wird deine Position (${l.position.qty > 0 ? 'long' : 'short'} ${num(Math.abs(l.position.qty))}) ` +
            (l.autoExit ? 'geschlossen: Der Auto-Ausstieg läuft, der Stop folgt jeder Kerze, spätestens der letzte Schlusskurs gilt. ' : 'geschlossen: in den letzten Tagen mit Auto-Ausstieg, spätestens zum letzten Schlusskurs. '),
        h('button', { class: 'chip', disabled: v.locked || look > 0, onclick: () => serial(() => roll(l.market, !l.rollPlanned)) }, l.rollPlanned ? 'Doch nicht rollen' : 'Rollen')));
    }
    // releases per market: today's results and what is announced
    const agenda = !evMin ? [] : v.legs.map(l => {
      const i = l.bars.length - 1, now = evs[l.market].day(i, evMin).map(e => `heute ${eventTitle(e)}${e.values.length ? ` (${eventValues(e).join('; ')})` : ''}`);
      const next = evs[l.market].ahead(i, evMin).map(e => `${whenText(e.in)} ${e.name}`);
      return now.length + next.length ? h('span', {}, h('b', {}, `${marketName(l.market)}: `), [...now, ...next].join(' · ')) : null;
    }).filter(Boolean);
    if (agenda.length) notes.push(h('p', { class: 'uat-note gm' }, h('b', {}, 'Termine'), ...agenda.flatMap(x => [h('br'), x])));
    banner.replaceChildren(...notes);
    legChips.replaceChildren(...v.legs.map(l => h('button', { class: 'chip', 'aria-pressed': String(l.market === cur), onclick: () => select(l.market) },
      `${marketName(l.market)} (${l.market})`, l.position.qty ? h('small', {}, ` ${l.position.qty > 0 ? 'long' : 'short'} ${num(Math.abs(l.position.qty))}`) : null,
      l.ended ? h('small', {}, ' · Daten zu Ende') : null)));
    log.replaceChildren(...events.slice(-40).reverse().map(e => h('li', {}, `${berlinTime(new Date(e.ts))} · ${eventText(e)}`)));
    renderControls();
    renderDays();
    renderOrders(v);
    updateSize();
    renderStats();
    canvas.classList.toggle('marking', marking);
    drawChart(v);
    const day = bars().length - 1, dec = mks[cur].dec ?? 2, now5 = [];
    for (let i = day; i > day - 5; i--) for (const x of figsOf(i)) now5.push(`${dmy(bars()[i].d)} ${figText(x, p => num(p, dec))}`);
    const upg = figs.up ? layers[cur].upgraded(day, figOpt()).map(u => upText(u, p => num(p, dec), d => dmy(bars()[d].d))) : [];
    figNote.textContent = (upg.length ? `${upg.join(' · ')}. ` : '') + (figs.groups.length ? `Chartfiguren der letzten 5 Kerzen: ${now5.join(' · ') || 'keine'}` : '');
  }
  function drawChart(v = view) {
    layers[cur].setLines(lines, figOpt());
    geo = draw(canvas, bars(), lines, mks[cur].bars.length, win(), vr, pins, counterGrey, look ? [] : v.orders.filter(o => o.market === cur), yOff, { layer: layers[cur], f: figs, opt: figOpt(), focus }, { layer: evs[cur], min: evMin, focus });
  }
  // window [a, b] of bar indices; b may lie up to half a window beyond today (free space for the lines' course)
  let geo = null;
  const bars = () => { const b = view.legs.find(l => l.market === cur).bars; return look ? b.slice(0, b.length - look) : b; };
  const win = () => {
    const day = bars().length - 1;
    span = Math.max(20, Math.min(span, day + 1));
    back = Math.max(-Math.floor(span / 2), Math.min(back, day + 1 - span));
    const b = day - back;
    return { a: b - span + 1, b };
  };
  const reset = () => { span = 250; back = -Math.round(span * 0.15); yOff = 0; };
  const zoom = (f, at = 0.5) => {
    const { a, b } = win(), keep = a + (b - a) * at, n = Math.round(span * f);
    span = n; back = bars().length - 1 - Math.round(keep + (n - 1) * (1 - at)); render();
  };
  canvas.addEventListener('wheel', e => { e.preventDefault(); const r = canvas.getBoundingClientRect(); zoom(e.deltaY > 0 ? 1.15 : 0.87, (e.clientX - r.left) / r.width); }, { passive: false });
  canvas.addEventListener('dblclick', () => { reset(); render(); });
  let drag = null;
  canvas.addEventListener('pointerdown', e => { drag = { x: e.clientX, y: e.clientY, back, yOff, moved: false }; canvas.setPointerCapture(e.pointerId); canvas.classList.add('drag'); });
  canvas.addEventListener('pointerup', e => {
    // a click without moving: in marking mode toggle the nearest line (within 6 px)
    if (drag && !drag.moved && marking && geo) {
      const r = canvas.getBoundingClientRect(), px = e.clientX - r.left, py = e.clientY - r.top;
      let best = null, bd = 6;
      for (const sg of geo.segs) {
        const dx = sg.x2 - sg.x1, dy = sg.y2 - sg.y1, t = Math.max(0, Math.min(1, ((px - sg.x1) * dx + (py - sg.y1) * dy) / (dx * dx + dy * dy || 1)));
        const dist = Math.hypot(px - (sg.x1 + t * dx), py - (sg.y1 + t * dy));
        if (dist < bd) { bd = dist; best = sg.key; }
      }
      if (best) { pins.has(best) ? pins.delete(best) : pins.add(best); render(); }
    }
    drag = null; canvas.classList.remove('drag');
  });
  canvas.addEventListener('pointerleave', () => { tip.hidden = true; if (focus !== null) { focus = null; drawChart(); } });
  canvas.addEventListener('pointermove', e => {
    if (!geo) return;
    const r = canvas.getBoundingClientRect(), x = e.clientX - r.left;
    if (drag) {
      if (Math.abs(e.clientX - drag.x) + Math.abs(e.clientY - drag.y) > 3) drag.moved = true;
      if (drag.moved) {
        back = drag.back + Math.round((e.clientX - drag.x) / geo.xw);
        yOff = drag.yOff + (e.clientY - drag.y) / geo.ph;
        tip.hidden = true; render();
      }
      return;
    }
    const at = geo.index(x), b = bars()[at];
    if (at !== focus) { focus = at; drawChart(); }
    if (!b) { tip.hidden = true; return; }
    tip.replaceChildren(h('b', {}, dmy(b.d)), h('br'), `O ${num(b.o, geo.dec)}  H ${num(b.h, geo.dec)}`, h('br'), `L ${num(b.l, geo.dec)}  C ${num(b.c, geo.dec)}`,
      ...figsOf(at).flatMap(q => [h('br'), h('b', { class: biasWord(q.dir)[1] }, biasWord(q.dir)[0]), ' ', figText(q, p => num(p, mks[cur].dec ?? 2))]),
      ...evs[cur].day(at, evMin).flatMap(q => { const [t, ...x] = eventLines(q); return [h('br'), h('b', {}, t), ...x.flatMap(y => [h('br'), y])]; }));
    tip.hidden = e.shiftKey;
    tip.style.left = `${Math.max(8, Math.min(x + 14, r.width - tip.offsetWidth - 8))}px`;
    tip.style.top = `${Math.max(8, e.clientY - r.top - 70)}px`;
  });
  reset();
  await tick(true);
  showFields();
  await select(cur);
  // arrow keys look back and forward (never past today: a new candle needs the button)
  const onKey = e => {
    if (!canvas.isConnected) { document.removeEventListener('keydown', onKey); return; }
    if (e.ctrlKey || e.metaKey || e.altKey || e.target.closest?.('input, select, textarea')) return;
    if (e.key === 'ArrowLeft') setLook(look + 1); else if (e.key === 'ArrowRight') setLook(look - 1); else return;
    e.preventDefault();
  };
  document.addEventListener('keydown', onKey);
  // holding shift hides the box at the mouse as long as the key is down, as in the chart
  const onShift = e => {
    if (!canvas.isConnected) { for (const t of ['keydown', 'keyup']) document.removeEventListener(t, onShift); return; }
    if (e.key === 'Shift') tip.hidden = e.shiftKey || !bars()[focus];
  };
  for (const t of ['keydown', 'keyup']) document.addEventListener(t, onShift);
  if (!practice) timer = setInterval(() => serial(tick).catch(e => console.error(e)), 30000);
}

function eventText(e) {
  const m = e.data?.market ? `${marketName(e.data.market)}: ` : '';
  switch (e.type) {
    case 'session.start': return `Konto eröffnet, Startkapital ${usd(e.data.startCapital)}`;
    case 'day.settle': return `${m}neue Kerze`;
    case 'pause.skip': return `${m}Feiertagspause übersprungen (${e.data.to - e.data.from + 1} Tage)`;
    case 'order.autocancel': return e.data.reason === 'Kontrakt läuft aus' ? `Order ${e.data.id} gelöscht: kein Einstieg in den letzten Tagen des Kontrakts` : e.data.reason === 'Kontraktende' ? `Order ${e.data.id} mit dem Kontrakt abgelaufen – im neuen Kontrakt bewusst neu setzen` : e.data.reason === 'Position geschlossen' ? `Order ${e.data.id} gelöscht: Position ist geschlossen` : `Einstiegsorder ${e.data.id} vor der Pause gelöscht`;
    case 'margin.call': return `Margin Call: Konto ${usd(e.data.equity)} unter ${usd(e.data.maintenance)}`;
    case 'margin.clear': return `Margin Call aufgehoben (${e.data.reason})`;
    case 'fill': return `${m}${e.data.side === 'buy' ? 'Kauf' : 'Verkauf'} ${num(e.data.qty)} zu ${num(e.data.price)}${e.data.reason === 'margin' ? ' (Zwangsglattstellung)' : e.data.reason === 'Kontraktende' ? ' (Kontraktende, nicht gerollt)' : e.data.reason === 'gleiche Kerze' ? ' (Schutz-Stop schon in der Einstiegskerze erreicht)' : ''}`;
    case 'order.place': return e.data.parent ? `${m}Schutz-Stop ${e.data.id} gesetzt bei ${num(e.data.price)}`
      : `${m}Order ${e.data.id}: ${e.data.side === 'buy' ? 'Kauf' : 'Verkauf'} ${num(e.data.qty)} ${e.data.type}${e.data.price != null && e.data.type !== 'market' ? ' ' + num(e.data.price) : ''}` +
        (e.data.protect != null ? `, Schutz-Stop ${num(e.data.protect)}` : '') +
        (e.data.sizing && Math.abs(e.data.sizing.suggested - e.data.qty) > 1e-9 ? ` (Vorschlag für ${e.data.sizing.pct} %: ${num(e.data.sizing.suggested)})` : '');
    case 'roll.plan': return `${m}${e.data.on ? 'wird am Kontraktende gerollt' : 'wird doch nicht gerollt'}`;
    case 'exit.auto': return `${m}Auto-Ausstieg ${e.data.on ? `an${e.data.rule ? ': ' + ruleText('stop', e.data.rule) : ''}` : 'aus'}`;
    case 'position.roll': return `${m}in den neuen Kontrakt gerollt zu ${num(e.data.price)} (Gebühr ${num(e.data.fee)} $)`;
    case 'order.cancel': return `Order ${e.data.id} gelöscht (${e.data.reason ?? ''})`;
    case 'order.modify': return e.data.auto ? (e.data.triggered ? `Order ${e.data.id} ausgelöst, steht als Limit` : e.data.trail ? `Schutz-Stop ${e.data.id} nachgezogen auf ${num(e.data.price)} (Auto-Ausstieg${e.data.trail === 'contract' ? ', Kontrakt endet' : ''})` : `Swapline-Order ${e.data.id} nachgezogen auf ${num(e.data.price)}`) : `Order ${e.data.id} geändert${e.data.price != null ? ' auf ' + num(e.data.price) : ''}`;
    case 'checkpoint': return 'Kontrollpunkt';
    default: return e.type;
  }
}

// --- lines and drawing ----------------------------------------------------------------------------------------
function draw(canvas, vb, raw, N, { a, b: last }, rules, pins = new Set(), counterGrey = false, orders = [], yOff = 0, figs = null, evt = null) {
  const dpr = window.devicePixelRatio || 1, W = canvas.clientWidth, H = canvas.clientHeight;
  canvas.width = W * dpr; canvas.height = H * dpr;
  const g = canvas.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, W, H);
  const css = getComputedStyle(document.documentElement), col = n => css.getPropertyValue(n).trim();
  const day = vb.length - 1, span = last - a + 1, pad = { l: 8, r: 64, t: 10, b: 24 };
  const end = Math.min(last, day), vis = vb.slice(a, end + 1);
  let lo = Math.min(...vis.map(b => b.l)), hi = Math.max(...vis.map(b => b.h));
  const m = (hi - lo) * 0.06 || 1; lo -= m; hi += m;
  const sh = (hi - lo) * yOff; lo += sh; hi += sh; // manual vertical shift
  const xw = (W - pad.l - pad.r) / span, X = j => pad.l + (j - a + 0.5) * xw, Y = p => pad.t + (hi - p) / (hi - lo) * (H - pad.t - pad.b);
  // grid and price axis
  g.font = '11px "IBM Plex Mono", monospace'; g.fillStyle = col('--ink-3'); g.strokeStyle = col('--grid'); g.lineWidth = 1;
  for (let k = 0; k <= 5; k++) { const p = lo + (hi - lo) * k / 5, y = Y(p); g.beginPath(); g.moveTo(pad.l, y); g.lineTo(W - pad.r, y); g.stroke(); g.fillText(num(p, p < 10 ? 4 : 2), W - pad.r + 6, y + 4); }
  // date axis: first trading day of each month (or quarter on long spans)
  // months per label so that labels stay at least ~48 px apart (1, 2, 3, 6 or 12 months)
  const monthPx = xw * 21, every = [1, 2, 3, 6, 12].find(k => k * monthPx >= 48) ?? 24;
  for (let j = a + 1; j <= end; j++) {
    const m0 = +vb[j - 1].d.slice(5, 7), m1 = +vb[j].d.slice(5, 7);
    if (m0 !== m1 && (m1 - 1) % every === 0) g.fillText(`${vb[j].d.slice(5, 7)}/${vb[j].d.slice(2, 4)}`, X(j) - 14, H - 6);
  }
  // lines, orders and candles stay inside the plot area (also when shifted vertically)
  g.save(); g.beginPath(); g.rect(pad.l, pad.t, W - pad.l - pad.r, H - pad.t - pad.b); g.clip();
  // swaplines known today
  const segs = [];
  if (raw) {
    const sel = { l: new Set(rules.lengths), s: new Set(rules.sides), ratio: rules.ratio };
    for (const l of linesInView(raw, { asOf: day, N, sel, view: { a, b: last }, lastBar: last, y0: lo, y1: hi, minLength: 20 })) {
      const s = Math.max(l.t[0], a), e = l.b != null && l.b <= day ? l.b : last, p = j => priceAt(l, j);
      // straight for linear lines, short segments for log lines (curves on the price axis)
      const path = (j0, j1) => { g.beginPath(); g.moveTo(X(j0), Y(p(j0))); const n = l.log ? Math.max(1, Math.ceil(Math.abs(X(j1) - X(j0)) / 6)) : 1;
        for (let k = 1; k <= n; k++) { const j = j0 + (j1 - j0) * k / n; g.lineTo(X(j), Y(p(j))); } g.stroke(); };
      const key = `${l.s}${l.d}${l.t[0]}:${l.m}`, pinned = pins.has(key);
      segs.push({ key, x1: X(s), y1: Y(p(s)), x2: X(e), y2: Y(p(e)), line: { p: l.p, m: l.m, e: l.e, log: !!l.log } });
      if (pinned) { g.strokeStyle = col('--fresh'); g.lineWidth = 6; g.globalAlpha = 0.45; g.setLineDash([]); path(s, e); g.globalAlpha = 1; }
      // counter lines (rising resistance, falling support) greyed out on request
      const counter = counterGrey && !pinned && (l.s === 'u' ? l.d === 'r' : l.d === 'f');
      g.globalAlpha = counter ? 0.45 : 1;
      g.strokeStyle = counter ? col('--ink-3') : col(l.s === 'u' ? '--supply' : '--demand'); g.lineWidth = pinned ? 2.2 : 1.4;
      g.setLineDash([]); path(s, Math.min(l.e, e));
      if (e > l.e) { g.setLineDash([5, 4]); path(Math.max(l.e, s), e); }
      if (l.b === day && last === day) { g.setLineDash([]); const x = X(day), y = Y(p(day)); g.beginPath(); g.moveTo(x - 4, y - 4); g.lineTo(x + 4, y + 4); g.moveTo(x + 4, y - 4); g.lineTo(x - 4, y + 4); g.stroke(); }
    }
    g.setLineDash([]); g.globalAlpha = 1;
  }
// standing orders of this market: dashed line at the order price, label at the right edge
g.font = '11px "IBM Plex Mono", monospace';
for (const o of orders) for (const [px, tag] of [[o.price, o.type === 'limit' ? 'L' : 'S'], ...(o.type === 'stopLimit' ? [[o.limit, 'L']] : [])]) {
  if (px == null || px < lo || px > hi) continue;
  const y = Y(px), c = col(o.side === 'buy' ? '--bull' : '--bear');
  g.strokeStyle = g.fillStyle = c; g.lineWidth = 1; g.setLineDash([2, 3]);
  g.beginPath(); g.moveTo(pad.l, y); g.lineTo(W - pad.r, y); g.stroke(); g.setLineDash([]);
  g.fillText(`${o.side === 'buy' ? 'K' : 'V'}${tag} ${num(o.qty)}`, W - pad.r - 64, y - 3);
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
  if (figs?.f.up) drawUpgraded(g, figs.layer.upgraded(day, figs.opt), { a, b: last, i: day, X, Y, col, font: '"IBM Plex Mono", monospace', num: p => num(p, p < 10 ? 4 : 2) });
  if (figs) drawFigures(g, figs.layer, vb, { ...figs, a, b: end, X, Y, xw, col, font: '"IBM Plex Mono", monospace' });
  if (evt) drawStorm(g, evt.layer, vb, { a, b: end, X, Y, min: evt.min, col, font: '"IBM Plex Mono", monospace' });
  if (evt) drawEvents(g, evt.layer, { a, b: last, last: day, X, xw, bottom: H - pad.b, min: evt.min, col, font: '"IBM Plex Mono", monospace', focus: evt.focus });
  g.restore();
  const dec = Math.max(0, Math.min(6, Math.ceil(-Math.log10((hi - lo) / 400))));
  return { xw, dec, segs, ph: H - pad.t - pad.b, index: x => Math.max(a, Math.min(end, a + Math.floor((x - pad.l) / xw))) };
}

// --- start ------------------------------------------------------------------------------------------------------
root.replaceChildren(h('div', { class: 'wrap' }, h('p', { class: 'uat-note' }, 'Verbinde mit dem Server-Speicher …')));
const db = await withTimeout(window.claude?.use?.('db') ?? Promise.resolve(null), 15000);
serverOk = !!db;
store = anchorStore = db ? dbStore(db) : localStore(storage);
markets = await fetchJSON('markets.json').catch(() => []);
showList().catch(e => root.replaceChildren(h('p', { class: 'uat-note warn' }, `Fehler: ${e.message}`)));
