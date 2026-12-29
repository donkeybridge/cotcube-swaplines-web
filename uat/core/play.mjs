// Playing a trade through from a day in the chart: one strategy (entry + stop + target) on one market, candle by candle,
// under the rules of the UAT (session.mjs candle()). Nothing is stored. One trade per run: it ends when the position is
// closed or the entry order has expired.
//
// Strategy: { name, entry: spec, stop: spec, target: R or 0, days: candles the entry order stands, roll: true | false }.
// Entries (kind 'entry'): fn(ctx, params) -> order fields { type, price | line, offset } or a text why there is none.
// Stops (kind 'pstop'): fn(ctx, params) -> price or null; trail: true = asked again after every candle, only ever tighter.
// ctx, all as of the evening: bar(k) candle k days back, long, tick, atr (true range, 20 days), entry (expected or real
// entry price), best (best price since the entry), ahead / behind = nearest swapline to break / that holds the trade.
import { addRule, ruleOf, ruleSpec, stopFrom, STOP_DEFAULT } from './rules.mjs';
import { apply, emptyState, equity } from './state.mjs';
import { candle, DEFAULT_PARAMS } from './session.mjs';
import { validate, linePriceFor, linePrice, entryClosed } from './orders.mjs';
import { trades } from './trades.mjs';
import { prepare, oneTwoThreeAt } from './patterns.mjs';

const ticks = (value, label = 'Abstand in Ticks') => ({ label, value, min: 0, step: 1 });
const n = (label, value) => ({ label, value, min: 1, step: 1 });
const x = (value, label = 'mal ATR') => ({ label, value, min: 0.1, step: 0.1 });
const extreme = (c, k, low) => { let v = null; for (let j = 0; j < k && c.bar(j); j++) { const p = low ? c.bar(j).l : c.bar(j).h; v = v == null ? p : low ? Math.min(v, p) : Math.max(v, p); } return v; };
const dir = c => c.long ? 1 : -1;

// days: how long the order stands unless the strategy says otherwise. Pullbacks that come at all come within 20 candles
// (8 markets, 2015-2025: filled after 10 / 20 / 30 / 60 candles 54 / 61 / 63 / 63 %).
addRule('entry', 'linie', { label: 'Bruch der Swapline', params: { ticks: ticks(1) },
  fn: (c, p) => c.ahead ? { type: 'line', line: c.ahead, offset: p.ticks } : `keine ${c.long ? 'fallende Linie über' : 'steigende Linie unter'} dem Kurs` });
addRule('entry', 'markt', { label: 'Markt, nächste Eröffnung', fn: () => ({ type: 'market' }) });
addRule('entry', 'ausbruch', { label: 'Bruch des letzten Hochs/Tiefs', params: { n: n('Kerzen', 5), ticks: ticks(1) },
  fn: (c, p) => ({ type: 'stop', price: extreme(c, p.n, !c.long) + dir(c) * p.ticks * c.tick }) });
addRule('entry', 'ruecksetzer', { label: 'Rücksetzer (Limit)', days: 20, params: { x: x(1) }, fn: (c, p) => ({ type: 'limit', price: c.bar(0).c - dir(c) * p.x * c.atr }) });
addRule('entry', 'anlinie', { label: 'Rücksetzer an die Swapline', follow: true, days: 20, params: { ticks: ticks(1) },
  fn: (c, p) => c.behind ? { type: 'limit', src: c.behind, price: linePrice(c.behind, c.day + 1) + dir(c) * p.ticks * c.tick } : `keine ${c.long ? 'steigende Linie unter' : 'fallende Linie über'} dem Kurs` });

// cheap entry in front of the line that should break: keeps to the line of the first evening, never worse than the last close
addRule('entry', 'vorlinie', { label: 'Limit vor der Linie', follow: true, days: 20, params: { x: { label: 'Abstand mal ATR', value: 0.5, min: 0, step: 0.05 } },
  fn: (c, p) => { const l = c.held ?? c.ahead; if (!l) return `keine ${c.long ? 'fallende Linie über' : 'steigende Linie unter'} dem Kurs`;
    const px = linePrice(l, c.day + 1) - dir(c) * p.x * c.atr; return { type: 'limit', src: l, price: c.long ? Math.min(px, c.bar(0).c) : Math.max(px, c.bar(0).c) }; } });

addRule('pstop', 'stab', { label: 'Stab für Stab nachziehen', trail: true, params: { ticks: ticks(1) },
  fn: (c, p) => stopFrom({ ...STOP_DEFAULT, ticks: p.ticks }, c.bars, c.day, c.long ? 'long' : 'short', c.tick) });
addRule('pstop', 'kerzen', { label: 'fest: Tief/Hoch der letzten Kerzen', params: { n: n('Kerzen', 10), ticks: ticks(1) },
  fn: (c, p) => extreme(c, p.n, c.long) - dir(c) * p.ticks * c.tick });
addRule('pstop', '123', { label: '1-2-3: hinter Punkt 3', none: 'kein 1-2-3', params: { groesse: { label: 'Schwünge (0 klein, 1 mittel, 2 groß)', value: 0, min: 0, step: 1 }, ticks: ticks(1) },
  fn: (c, p) => { const x = c.points(Math.min(2, Math.round(p.groesse))); return x && x[2][1] - dir(c) * p.ticks * c.tick; } });
addRule('pstop', 'atr', { label: 'fest: ATR-Abstand', params: { x: x(2) }, fn: (c, p) => c.entry - dir(c) * p.x * c.atr });
addRule('pstop', 'zug', { label: 'ATR-Abstand nachziehen', trail: true, params: { x: x(3) }, fn: (c, p) => (c.best ?? c.entry) - dir(c) * p.x * c.atr });
addRule('pstop', 'linie', { label: 'an der Swapline entlang', trail: true, params: { x: x(0.25, 'Abstand mal ATR') },
  fn: (c, p) => c.behind ? linePrice(c.behind, c.day + 1) - dir(c) * p.x * c.atr : null });

export const STRATS = [
  { name: 'Linienbruch, Stab für Stab', entry: { id: 'linie' }, stop: { id: 'stab' }, target: 0 },
  { name: 'Linienbruch, 3 ATR nachgezogen', entry: { id: 'linie' }, stop: { id: 'zug' }, target: 0 },
  { name: 'Ausbruch, 1-2-3, 2 R', entry: { id: 'ausbruch' }, stop: { id: '123' }, target: 2 },
  { name: 'Limit vor der Linie, 2 ATR, 2 R', entry: { id: 'vorlinie' }, stop: { id: 'atr' }, target: 2 },
  { name: 'Rücksetzer an die Linie, Stop an der Linie, 3 R', entry: { id: 'anlinie' }, stop: { id: 'linie', x: 0.5 }, target: 3 },
  // the entry does nothing here: what the others earn beyond this one comes from their entry
  { name: 'Markt, 3 ATR nachgezogen (Van Tharp)', entry: { id: 'markt' }, stop: { id: 'zug' }, target: 0 },
].map(cleanStrat);
// stored strategies: unknown rules and wrong numbers fall back to defaults
export function cleanStrat(s) {
  const spec = (kind, v, d) => { try { return ruleSpec(kind, v); } catch { return ruleSpec(kind, { id: d }); } };
  const entry = spec('entry', s?.entry, 'linie');
  return { name: String(s?.name ?? 'Strategie').slice(0, 60), entry, stop: spec('pstop', s?.stop, 'stab'),
    target: Number.isFinite(s?.target) && s.target > 0 ? s.target : 0, days: Number.isInteger(s?.days) && s.days > 0 ? s.days : ruleOf('entry', entry.id).days ?? 10, roll: s?.roll !== false };
}

const preps = new WeakMap(), prep = bars => { if (!preps.has(bars)) preps.set(bars, prepare(bars)); return preps.get(bars); };
function atr(bars, i, len = 20) {
  let sum = 0, k = 0;
  for (let j = Math.max(1, i - len + 1); j <= i; j++, k++) sum += Math.max(bars[j].h, bars[j - 1].c) - Math.min(bars[j].l, bars[j - 1].c);
  return k ? sum / k : bars[i].h - bars[i].l;
}

// linesAt(day) -> { up, down }: nearest falling resistance above
// and rising support below the price, known and unbroken that evening. first: a line chosen by hand for the first evening.
export function createPlay({ market, bars, rolls, day, side, strat, linesAt = () => ({}), first = null }) {
  const long = side === 'long', st = cleanStrat(strat), sg = long ? 1 : -1, tick = market.tick, sym = market.sym;
  const run = { market, bars, rolls, start: day, long, strat: st, events: [], state: null, status: 'wartet', note: '', stops: [], entry: null, exit: null, target: null, manual: false, line: null };
  let s = emptyState();
  const add = async (type, data) => { const e = { type, data, ts: `${bars[Math.min(s.legs?.[sym]?.day ?? day, bars.length - 1)].d}T20:30:00.000Z`, session: 'play', v: 3 }; run.events.push(e); s = apply(s, e); run.state = s; };
  const today = () => s.legs[sym].day, pos = () => s.legs[sym].position.qty;
  const stopOrder = () => Object.values(s.orders).find(o => o.role === 'exit' && o.type === 'stop');
  const entryOrder = () => Object.values(s.orders).find(o => o.role === 'entry');
  let best = null;
  const ctx = (entry = null) => {
    const d = today(), l = linesAt(d), pick = first && d === day ? first : null;
    return { bars, day: d, bar: k => k >= 0 ? bars[d - k] : undefined, long, tick, atr: atr(bars, d), entry, best, held: run.line, points: level => oneTwoThreeAt(prep(bars), d, long, level),
      ahead: pick && (pick.s === 'u') === long ? pick : long ? l.up : l.down, behind: pick && (pick.s === 'u') !== long ? pick : long ? l.down : l.up };
  };
  const slim = l => ({ p: l.p, m: l.m, e: l.e, log: !!l.log });
  const fail = text => { run.status = 'kein Einstieg'; run.note = text; };
  const mark = () => { const o = stopOrder(); if (o) run.stops.push([today() + 1, o.price]); };

  run.begin = async () => {
    await add('session.start', { startCapital: 1e9, ruleset: 2, params: { fee: DEFAULT_PARAMS.fee, exits: DEFAULT_PARAMS.exits, practice: true },
      legs: [{ market: sym, asOf: { i: day, d: bars[day].d }, multiplier: market.multiplier, tick, marginPct: null }] });
    if (entryClosed(s, sym, bars, rolls)) return fail('Der Kontrakt läuft in den nächsten 3 Kerzen aus, da ist kein Einstieg erlaubt');
    const c = ctx(), o = ruleOf('entry', st.entry.id).fn(c, st.entry);
    if (typeof o === 'string') return fail(o);
    if (o.line) { run.line = o.line; o.line = slim(o.line); }
    if (o.src) run.line = o.src;
    const { src, ...fields } = o, order = { ...fields, id: 'e', market: sym, side: long ? 'buy' : 'sell', role: 'entry', qty: 1, validity: { days: st.days }, placedDay: day, expires: day + st.days };
    if (order.type === 'line') order.price = linePriceFor(order, day, tick);
    const ref = order.price ?? bars[day].c, px = ruleOf('pstop', st.stop.id).fn({ ...c, entry: ref }, st.stop);
    if (px == null) return fail(ruleOf('pstop', st.stop.id).none ?? `keine ${long ? 'steigende Linie unter' : 'fallende Linie über'} dem Kurs für den Stop`);
    if (!((ref - px) * sg >= tick * 0.999)) return fail(`der Stop läge nicht ${long ? 'unter' : 'über'} dem Einstieg`);
    order.protect = px;
    try { validate(order, s); } catch (e) { return fail(e.message); }
    await add('order.place', order);
  };

  // the next candle; false when the run is over
  run.step = async () => {
    if (run.done()) return false;
    const before = pos(), k = run.events.length, b = await candle(() => s, add, sym, { bars, rolls });
    if (!b) { run.status = pos() ? 'Daten zu Ende' : 'kein Einstieg'; run.note ||= 'Die Kurse sind zu Ende'; run.over = true; return false; }
    const d = today(), fills = run.events.slice(k).filter(e => e.type === 'fill');
    const inn = !before && fills.find(f => (f.data.side === 'buy') === long);
    if (inn) {
      const o = run.events.find(e => e.type === 'order.place' && e.data.id === 'e').data;
      const protect = run.events.findLast(e => e.type === 'order.modify' && e.data.id === 'e' && e.data.protect != null)?.data.protect ?? o.protect;
      run.entry = { day: d, price: inn.data.price, stop: protect }; run.stops.push([d, protect]); run.status = 'läuft';
      best = inn.data.price; // the entry candle itself: its extreme may lie before the entry
    }
    const out = fills.find(f => (f.data.side === 'buy') !== long);
    if (out) {
      const why = out.data.orderId === 't' ? 'Ziel' : out.data.orderId === 'm' ? 'von Hand' : out.data.reason === 'Kontraktende' ? 'Kontraktende' : 'Stop';
      run.exit = { day: d, price: out.data.price, why }; run.status = 'beendet'; run.note = why; return false;
    }
    if (!pos()) {
      const o = entryOrder();
      if (!o) { fail({ Spielpause: 'Einstiegsorder zum Jahresende gelöscht', 'Kontrakt läuft aus': 'Einstiegsorder vor dem Kontraktende gelöscht' }[run.events.findLast(e => e.type === 'order.autocancel')?.data.reason] ?? `in ${st.days} Kerzen nicht erreicht`); return false; }
      // an order that moves with its line takes its stop along (asked again every evening); no valid stop: all stays
      const follow = ruleOf('entry', st.entry.id).follow;
      if (follow || o.type === 'line') {
        const c = ctx(), q = follow ? ruleOf('entry', st.entry.id).fn(c, st.entry) : { price: o.price };
        const px = q.price ? ruleOf('pstop', st.stop.id).fn({ ...c, entry: q.price }, st.stop) : null;
        if (px != null && (q.price - px) * sg >= tick * 0.999) { if (follow) run.line = q.src; await add('order.modify', { id: 'e', price: q.price, protect: px, auto: true }); }
      }
      return true;
    }
    if (!inn) best = long ? Math.max(best, b.h) : Math.min(best, b.l);
    const risk = Math.abs(run.entry.price - run.entry.stop);
    if (inn && st.target && risk > 0) {
      run.target = run.entry.price + sg * st.target * risk;
      if (run.target > 0) await add('order.place', { id: 't', market: sym, side: long ? 'sell' : 'buy', type: 'limit', price: run.target, qty: 1, role: 'exit', validity: { days: null }, placedDay: d, expires: null });
    }
    if (st.roll && !s.rollPlan?.[sym]) await add('roll.plan', { market: sym, on: true });
    const rule = ruleOf('pstop', st.stop.id), so = stopOrder();
    if (rule.trail && so && !run.manual) {
      const px = rule.fn(ctx(run.entry.price), st.stop);
      if (px != null && (px - so.price) * sg > 1e-9) await add('order.modify', { id: so.id, price: px, auto: true });
    }
    // the target goes along with a roll as well (the UAT ends it with the contract; here it belongs to the strategy)
    if (run.target > 0 && !s.orders.t) await add('order.place', { id: 't', market: sym, side: long ? 'sell' : 'buy', type: 'limit', price: run.target, qty: 1, role: 'exit', validity: { days: null }, placedDay: d, expires: null });
    mark();
    return true;
  };
  run.done = () => !!run.over || run.status === 'beendet' || run.status === 'kein Einstieg';
  run.day = () => today();
  run.atr = () => atr(bars, today());
  run.order = () => entryOrder() ?? null;
  run.stop = () => stopOrder()?.price ?? null;
  // by hand: a stop price (from then on it stays there), or out at the next open
  run.setStop = async price => {
    const so = stopOrder(), c = bars[today()].c;
    if (!so) throw new Error('Noch keine Position');
    if (!(price > 0) || !((c - price) * sg > 0)) throw new Error(`Der Stop muss ${long ? 'unter' : 'über'} dem letzten Schluss liegen`);
    run.manual = true; await add('order.modify', { id: so.id, price }); if (run.stops.at(-1)?.[0] === today() + 1) run.stops.pop(); mark();
  };
  run.close = async () => {
    if (!pos()) throw new Error('Noch keine Position');
    if (!s.orders.m) await add('order.place', { id: 'm', market: sym, side: long ? 'sell' : 'buy', type: 'market', qty: 1, role: 'exit', validity: { days: 1 }, placedDay: today(), expires: today() + 1 });
  };
  // result in R: closed trades with both fees, open ones at the last close (their exit fee is still to come)
  run.r = () => {
    if (!run.entry) return null;
    const [t] = trades(run.events);
    return t.r ?? (t.risk > 0 ? (equity(s) - 1e9) / t.risk : null);
  };
  return run;
}
