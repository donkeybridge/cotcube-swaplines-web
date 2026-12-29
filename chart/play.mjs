// "Durchspielen": from the day set in the chart, one or several trades run candle by candle in windows of their own —
// one strategy, all six strategies on this market, or one strategy on the favourite markets (same calendar day). Every
// window plays both sides at once; long or short is a switch inside, it only changes what is shown. The
// rules are those of the UAT (uat/core/play.mjs). Nothing is stored except the strategies; closing returns to the chart.
import { linesInView, priceAt } from './core.mjs';
import { createPlay, cleanStrat, STRATS } from './uat/core/play.mjs';
import { rulesFor, ruleSpec } from './uat/core/rules.mjs';

export const PLAY_DEFAULT = { v: 3, mode: 'all', pick: 0, strats: STRATS };
export const MODES = [['one', '1 Strategie'], ['all', `${STRATS.length} Strategien`], ['markets', '4 Märkte']];
const MAX = 4, ALL = new Set(['5', '1', 'q', 's']), RUN_MS = 350, LIMIT = 750;
export function cleanPlay(p) {
  const strats = STRATS.map((d, k) => {
    const s = Array.isArray(p?.strats) && p.strats[k] ? p.strats[k] : d;
if (p?.v === 3 || s === d) return cleanStrat(s);
    // stored before defaults changed: the pullback became the limit in front of the line, the fixed stop 1-2-3, pullback orders stand 20 candles
    if (s.name === 'Rücksetzer, 2 ATR, 2 R' && s.entry?.id === 'ruecksetzer') return cleanStrat(d);
    if (p?.v === 2) return cleanStrat(s);
    if (s.name === 'Ausbruch, fester Stop, 2 R' && s.stop?.id === 'kerzen') return cleanStrat({ ...s, name: d.name, stop: d.stop });
    return cleanStrat(s.days === 10 ? { ...s, days: undefined } : s);
  });
  return { v: 3, mode: MODES.some(([m]) => m === p?.mode) ? p.mode : 'all', pick: STRATS[p?.pick] ? p.pick : 0, strats };
}

function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v); else if (k === 'class') el.className = v; else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of kids.flat()) if (c != null && c !== false) el.append(c instanceof Node ? c : String(c));
  return el;
}
const num = (v, d = 2) => v.toLocaleString('de-DE', { minimumFractionDigits: d, maximumFractionDigits: d });
const rText = r => r == null ? '–' : `${r > 0 ? '+' : ''}${num(r)} R`;
const dmy = d => d.split('-').reverse().join('.');
const css = n => getComputedStyle(document.documentElement).getPropertyValue(n).trim();

// nearest falling resistance above and nearest rising support below the last close, as known that evening: lines over
// 3 months first, else over a month. A line broken that day is no longer one.
export function linesNear(raw, bars, day, ratio) {
  const c = bars[day].c, seen = linesInView(raw, { asOf: day, N: bars.length, sel: { l: ALL, s: new Set(['u', 'l']), ratio }, view: { a: day, b: day }, lastBar: day, minLength: 20 }).filter(l => l.b !== day);
  const pick = (s, d, sign) => {
    const list = seen.filter(l => l.s === s && l.d === d).map(l => ({ l, dist: (priceAt(l, day + 1) - c) * sign })).filter(x => x.dist > 0).sort((a, b) => a.dist - b.dist);
    return (list.find(x => x.l.e - x.l.t[0] > 63) ?? list[0])?.l ?? null;
  };
  return { up: pick('u', 'f', 1), down: pick('l', 'r', -1) };
}

// host: { sym, date, prefs, save(), favorites, source(sym) -> { market, bars, rolls, raw }, first, ratio }
export async function openPlay(host) {
  const { prefs } = host, SIDES = ['long', 'short'], live = w => w.runs && SIDES.some(s => !w.runs[s].done());
  let side = 'long';
  let wins = [], big = null, timer = null, busy = false, closed = false, steps = 0;
  const grid = h('div', { class: 'play-grid' }), note = h('p', { class: 'uat-note', role: 'status' }), sums = h('div', { class: 'table-wrap' });
  const next = h('button', { class: 'chip primary', onclick: () => { stop(); advance(1); } }, 'Nächste Kerze →');
  const auto = h('button', { class: 'chip', 'aria-pressed': 'false', onclick: () => timer ? stop() : start() }, 'Laufen lassen');
  const end = h('button', { class: 'chip', onclick: () => { stop(); advance(LIMIT); } }, 'Bis zum Ende');
  const again = h('button', { class: 'chip', onclick: () => { stop(); build(); } }, 'Neu ab Stichtag');
  const title = MODES.find(([m]) => m === prefs.mode)[1];
  const sides = h('div', { class: 'chips', role: 'group', 'aria-label': 'Richtung' }, SIDES.map(s => h('button', { class: 'chip', 'aria-pressed': String(s === side), onclick: e => {
    side = s; sides.querySelectorAll('button').forEach(b => b.setAttribute('aria-pressed', String(b === e.currentTarget)));
    for (const w of wins) { w.run = w.runs?.[side] ?? null; if (w.run) w.msg.textContent = ''; w.px.value = ''; } refresh();
  } }, s === 'long' ? '▲ long' : '▼ short')));
  const box = h('div', { class: 'play', role: 'dialog', 'aria-modal': 'true', 'aria-label': `Durchspielen: ${title}`, tabindex: '-1' },
    h('div', { class: 'play-top' }, h('h2', {}, title), sides, next, auto, end, again, h('button', { class: 'chip', onclick: close }, 'Zurück zum Chart')), note, grid, sums,
    h('p', { class: 'note' }, 'Gleiche Regeln wie im UAT: Ausführung zum Orderpreis, bei Kurslücke zur Eröffnung; werden Stop und Ziel in einer Kerze berührt, zählt der Stop; Gebühren sind im Ergebnis drin. Die Stops stehen immer schon am Abend vorher. Zählt nicht fürs UAT.'));

  function keys(e) {
    if (e.key === 'Escape') { if (big) { big = null; layout(); } else close(); }
    else if (e.key === 'ArrowRight' && !e.target.closest('input, select')) { stop(); advance(1); e.preventDefault(); }
    e.stopPropagation(); // the chart behind keeps its day
  }
  function close() { stop(); closed = true; window.removeEventListener('keydown', keys, true); window.removeEventListener('resize', drawAll); document.body.style.overflow = ''; box.remove(); }
  function stop() { clearInterval(timer); timer = null; auto.setAttribute('aria-pressed', 'false'); auto.textContent = 'Laufen lassen'; }
  function start() { if (!wins.some(live)) return; timer = setInterval(() => advance(1), RUN_MS); auto.setAttribute('aria-pressed', 'true'); auto.textContent = 'Anhalten'; }

  async function advance(n) {
    if (busy) return;
    busy = true;
    try {
      while (n-- > 0 && !closed) {
        if (!wins.some(live)) break;
        await Promise.all(wins.filter(w => w.runs).flatMap(w => SIDES.map(s => w.runs[s].step())));
        steps++;
        if (n > 0 && steps % 40 === 0) { refresh(); await new Promise(r => setTimeout(r, 0)); }
      }
    } catch (e) { note.textContent = `Fehler: ${e.message}`; stop(); }
    busy = false;
    if (!wins.some(live)) stop();
    refresh();
  }

  // one window; restart(w) plays it again up to the current candle, e.g. after its strategy was changed
  function makeWin(sym, k) {
    const w = { sym, k, runs: null, run: null, src: null, cv: h('canvas', { class: 'play-cv', role: 'img', 'aria-label': 'Verlauf des Trades' }), head: h('div', { class: 'play-head' }), foot: h('div', { class: 'play-foot' }), msg: h('span', { class: 'uat-note', role: 'status' }) };
    const px = h('input', { type: 'number', step: 'any', class: 'uat-px', 'aria-label': 'Stop von Hand' });
    const hand = fn => async () => { if (busy) return; w.msg.textContent = ''; try { await fn(); } catch (e) { w.msg.textContent = e.message; } refresh(); };
    w.px = px;
    w.acts = h('span', { class: 'play-acts', hidden: true }, px, h('button', { class: 'chip', onclick: hand(() => w.run.setStop(+px.value)) }, 'Stop setzen'),
      h('button', { class: 'chip', onclick: hand(async () => { await w.run.close(); w.msg.textContent = 'Schließt zur nächsten Eröffnung.'; }) }, 'Schließen'));
    w.cv.addEventListener('click', () => { big = big === w ? null : w; layout(); });
    w.el = h('section', { class: 'play-win' }, w.head, w.cv, w.foot, w.acts, w.msg, prefs.mode === 'markets' ? null : editor(k, () => restart(w)));
    return w;
  }
  async function restart(w, upto = steps) {
    try {
      w.src ??= await host.source(w.sym);
      const { market, bars, rolls, raw } = w.src, day = bars.findLastIndex(b => b.d <= host.date);
      if (day < 60) throw new Error('Für diesen Tag gibt es hier keine Kurse');
      const memo = new Map(), linesAt = d => { if (!memo.has(d)) memo.set(d, raw ? linesNear(raw, bars, d, host.ratio) : {}); return memo.get(d); };
      const runs = {};
      for (const s of SIDES) {
        const run = runs[s] = createPlay({ market, bars, rolls, day, side: s, strat: prefs.strats[w.k], linesAt, first: w.sym === host.sym ? host.first : null });
        await run.begin();
        for (let n = 0; n < upto && await run.step(); n++);
      }
      w.runs = runs; w.run = runs[side]; w.msg.textContent = '';
    } catch (e) { w.runs = w.run = null; w.msg.textContent = `Geht nicht: ${e.message}`; }
    refresh();
  }
  async function build() {
    if (busy) return;
    busy = true; steps = 0; big = null; note.textContent = 'Lädt …';
    const syms = prefs.mode === 'markets' ? host.favorites.slice(0, MAX) : null;
    wins = syms ? syms.map(s => makeWin(s, prefs.pick)) : (prefs.mode === 'one' ? [prefs.pick] : prefs.strats.map((_, k) => k)).map(k => makeWin(host.sym, k));
    grid.replaceChildren(...wins.map(w => w.el));
    note.replaceChildren(prefs.mode === 'all' ? 'Klick auf einen Chart macht ihn groß. „Strategie ändern“ rechnet das Fenster bis zur aktuellen Kerze neu.' : '');
    if (prefs.mode !== 'all') note.append(picker());
    if (syms && !syms.length) note.replaceChildren('Noch keine Lieblingsmärkte: im Chart mit dem Stern neben der Marktauswahl bis zu vier Märkte merken.');
    layout();
    await Promise.all(wins.map(w => restart(w, 0)));
    busy = false; refresh();
  }
  // strategy chooser for the modes with a single strategy
  function picker() {
    const sel = h('select', { 'aria-label': 'Strategie', onchange: () => { prefs.pick = +sel.value; host.save(); stop(); build(); } }, prefs.strats.map((s, k) => h('option', { value: k, selected: k === prefs.pick }, s.name)));
    return h('span', { class: 'play-pick' }, 'Strategie ', sel, prefs.mode === 'markets' ? editor(prefs.pick, () => wins.forEach(w => restart(w))) : null);
  }
  function editor(k, changed) {
    const body = h('div', { class: 'play-edit' }), what = h('span', { class: 'play-what' }), set = x => { prefs.strats[k] = cleanStrat({ ...prefs.strats[k], ...x }); host.save(); fill(); changed(); };
    const numIn = (v, p, f) => h('input', { type: 'number', min: p.min, step: p.step ?? 'any', value: v, onchange: e => f(e.target.value === '' ? NaN : +e.target.value) });
    function fill() {
      const s = prefs.strats[k];
      const label = (kind, id) => rulesFor(kind).find(x => x.id === id).label;
      what.textContent = `${label('entry', s.entry.id)} · Stop ${label('pstop', s.stop.id)}${s.target ? ` · Ziel ${num(s.target, 1)} R` : ''}`;
      const rule = (kind, key, label) => {
        const r = rulesFor(kind).find(x => x.id === s[key].id);
        return h('div', {}, h('label', {}, `${label} `, h('select', { onchange: e => set({ [key]: ruleSpec(kind, { id: e.target.value }), ...(key === 'entry' ? { days: undefined } : {}) }) }, rulesFor(kind).map(x => h('option', { value: x.id, selected: x.id === r.id }, x.label)))),
          Object.entries(r.params).map(([n, p]) => h('label', {}, ` ${p.label} `, numIn(s[key][n], p, v => set({ [key]: { ...s[key], [n]: v } })))));
      };
      body.replaceChildren(
        h('div', {}, h('label', {}, 'Name ', h('input', { type: 'text', maxlength: 60, value: s.name, onchange: e => set({ name: e.target.value || 'Strategie' }) }))),
        rule('entry', 'entry', 'Einstieg'), rule('pstop', 'stop', 'Stop'),
        h('div', {}, h('label', {}, 'Ziel in R (0 = keins) ', numIn(s.target, { min: 0, step: 0.5 }, v => set({ target: v }))), h('label', {}, ' Einstieg gilt (Kerzen) ', numIn(s.days, { min: 1, step: 1 }, v => set({ days: v }))),
          h('label', {}, ' ', h('input', { type: 'checkbox', checked: s.roll, onchange: e => set({ roll: e.target.checked }) }), ' am Kontraktende rollen')),
        h('div', {}, h('button', { class: 'chip', onclick: () => set(structuredClone(STRATS[k])) }, 'Vorgabe')));
    }
    fill();
    return h('details', { class: 'help' }, h('summary', {}, 'Strategie ändern: ', what), body);
  }

  const state = r => r.status === 'beendet' ? `beendet: ${r.note}` : r.status === 'kein Einstieg' ? `kein Einstieg: ${r.note}` : r.status === 'wartet' ? 'wartet auf Einstieg' : r.status;
  function refresh() {
    if (closed) return;
    for (const w of wins) {
      const r = w.run?.r() ?? null, name = prefs.mode === 'markets' ? w.src?.name ?? w.sym : prefs.strats[w.k].name;
      w.head.replaceChildren(h('b', {}, name), h('span', { class: `play-r ${r > 0 ? 'bull' : r < 0 ? 'bear' : ''}` }, rText(r)), h('span', { class: 'uat-note' }, w.run ? state(w.run) : ''));
      w.acts.hidden = w.run?.status !== 'läuft';
      if (w.run) {
        const f = v => num(v, w.src.dec), o = w.run.order();
        w.foot.textContent = [w.run.entry ? `Einstieg ${f(w.run.entry.price)}` : o ? `Order ${o.price ? f(o.price) : 'zur Eröffnung'}, Stop ${f(o.protect)}` : '',
          w.run.exit ? `Ausstieg ${f(w.run.exit.price)}` : w.run.stop() ? `Stop ${f(w.run.stop())}${w.run.manual ? ' (von Hand)' : ''}` : '', w.run.target && !w.run.exit ? `Ziel ${f(w.run.target)}` : '',
          w.run.entry ? `${w.run.day() - w.run.entry.day + 1} Kerzen im Trade` : ''].filter(Boolean).join(' · ');
        if (document.activeElement !== w.px && w.run.stop()) w.px.value = +w.run.stop().toFixed(w.src.dec);
      }
    }
    const all = !wins.some(live), day = wins.find(w => w.run)?.run;
    next.disabled = end.disabled = auto.disabled = all;
    // both sides next to each other; the side shown above is bold
    const cell = (w, s) => { const r = w.runs?.[s], t = r ? `${rText(r.r())} · ${r.status === 'beendet' ? r.note : r.status}` : '–'; return h('td', {}, s === side ? h('b', {}, t) : t); };
    const sum = s => { const l = wins.map(w => w.runs?.[s].r()).filter(r => r != null); return l.length ? rText(l.reduce((a, b) => a + b, 0)) : '–'; };
    sums.replaceChildren(h('table', {}, h('thead', {}, h('tr', {}, ['', '▲ long', '▼ short'].map(t => h('th', {}, t)))),
      h('tbody', {}, wins.map(w => h('tr', {}, h('td', {}, prefs.mode === 'markets' ? w.src?.name ?? w.sym : prefs.strats[w.k].name), SIDES.map(s => cell(w, s)))),
        wins.length > 1 ? h('tr', {}, h('td', {}, 'Summe'), SIDES.map(s => h('td', {}, sum(s)))) : null)));
    box.dataset.day = day ? day.bars[day.day()].d : '';
    drawAll();
  }
  function layout() { grid.classList.toggle('four', wins.length === 4); grid.classList.toggle('single', wins.length === 1 || !!big); for (const w of wins) w.el.hidden = !!big && big !== w; drawAll(); }
  const drawAll = () => { for (const w of wins) if (!w.el.hidden && w.run) drawRun(w.cv, w.run, w.src.dec, big === w || wins.length === 1 ? 160 : 90); };

  document.body.append(box); document.body.style.overflow = 'hidden';
  window.addEventListener('keydown', keys, true); window.addEventListener('resize', drawAll);
  box.focus(); await build();
  return { close };
}

// candles up to the evening reached, the order or stop for the next candle, the stop's path, entry and exit
function drawRun(cv, run, dec, span) {
  const dpr = window.devicePixelRatio || 1, W = cv.clientWidth, H = cv.clientHeight, g = cv.getContext('2d');
  if (!W || !H) return;
  cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, W, H);
  const { bars } = run, z = run.day(), a = Math.max(0, z - span + 1), R = 58, B = 20, gap = Math.round(span * 0.1), xw = (W - R - 8) / (z - a + 1 + gap);
  const o = run.order(), stopPx = run.exit ? null : run.stop() ?? o?.protect ?? null, l = run.line, lp = l && (j => priceAt(l, j));
  let lo = Infinity, hi = -Infinity; for (let i = a; i <= z; i++) { lo = Math.min(lo, bars[i].l); hi = Math.max(hi, bars[i].h); }
  for (const p of [stopPx, o?.price, run.exit ? null : run.target]) if (p && Math.abs(p - bars[z].c) < (hi - lo) * 1.5) { lo = Math.min(lo, p); hi = Math.max(hi, p); }
  const pad = (hi - lo || 1) * 0.06; lo -= pad; hi += pad;
  const X = i => 8 + (i - a + 0.5) * xw, Y = p => 8 + (hi - p) / (hi - lo) * (H - B - 8), right = W - R;
  const line = (x1, y1, x2, y2, col, w = 1, dash = []) => { g.strokeStyle = col; g.lineWidth = w; g.setLineDash(dash); g.beginPath(); g.moveTo(x1, y1); g.lineTo(x2, y2); g.stroke(); g.setLineDash([]); };
  g.font = `11px ${css('--mono')}`; g.textBaseline = 'middle';
  for (let k = 0; k < 4; k++) { const p = lo + (hi - lo) * (k + 0.5) / 4; line(8, Y(p), right, Y(p), css('--grid')); g.fillStyle = css('--ink-3'); g.textAlign = 'left'; g.fillText(num(p, dec), right + 6, Y(p)); }
  for (const f of [0.15, 0.5, 0.8]) { const i = Math.round(a + (z - a) * f); g.textAlign = 'center'; g.fillText(dmy(bars[i].d), X(i), H - 8); }
  g.save(); g.beginPath(); g.rect(8, 0, right - 8, H - B); g.clip();
  line(X(run.start) + xw / 2, 0, X(run.start) + xw / 2, H, css('--ink-3'), 1, [2, 4]);
  if (l) { const s = Math.max(a, l.t?.[0] ?? a); for (let i = s; i < z + gap; i++) line(X(i), Y(lp(i)), X(i + 1), Y(lp(i + 1)), css(l.s === 'u' ? '--supply' : '--demand'), 1.5, i > z ? [3, 3] : []); }
  for (let i = a; i <= z; i++) {
    const b = bars[i], up = b.c >= b.o, x = X(i), w = Math.max(1, xw * 0.62), col = css('--candle');
    line(x, Y(b.h), x, Y(b.l), col); const y = Y(Math.max(b.o, b.c)), bh = Math.max(1, Math.abs(Y(b.o) - Y(b.c)));
    g.fillStyle = up ? css('--surface') : col; g.fillRect(x - w / 2, y, w, bh); g.strokeStyle = col; g.lineWidth = 1; if (w > 2) g.strokeRect(x - w / 2, y, w, bh);
  }
  const bear = css('--bear'), bull = css('--bull');
  run.stops.forEach(([d, p], k) => { const e = run.stops[k + 1]?.[0] ?? (run.exit ? run.exit.day + 1 : z + gap); if (e > a) line(X(Math.max(d, a)) - xw / 2, Y(p), X(e) - xw / 2, Y(p), bear, 2); });
  if (o) { if (o.price) line(X(z + 1) - xw / 2, Y(o.price), right, Y(o.price), css('--ink'), 1.5, [5, 3]); line(X(z + 1) - xw / 2, Y(o.protect), right, Y(o.protect), bear, 1.5, [5, 3]); }
  if (run.target && run.entry) line(Math.max(8, X(run.entry.day)), Y(run.target), run.exit ? X(run.exit.day) : right, Y(run.target), bull, 1.5, [5, 3]);
  const tri = (i, p, up, col) => { const x = X(i), y = Y(p), s = 6; g.fillStyle = col; g.strokeStyle = css('--surface'); g.lineWidth = 1.5; g.beginPath(); g.moveTo(x - s, y + (up ? s : -s)); g.lineTo(x + s, y + (up ? s : -s)); g.lineTo(x, y - (up ? s : -s)); g.closePath(); g.stroke(); g.fill(); };
  if (run.entry) tri(run.entry.day, run.entry.price, run.long, css('--focus'));
  if (run.exit) tri(run.exit.day, run.exit.price, !run.long, run.r() > 0 ? bull : bear);
  g.restore();
}
