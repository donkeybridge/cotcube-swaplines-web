// Orders (phase 6): types market, limit, stop, stop-limit and line (swapline order), OCO groups, validity, the lock
// window, and the fill rule against one daily bar. Fills: market at the open; limit / stop at the order price, or at
// the open when the market gaps beyond it; stop-limit becomes a limit once its stop is hit; OCO: the first filled
// order cancels its group, and when two of a group would fill in the same bar the one nearer to the open wins.
// A line order follows a line: after each candle its price is set to the line's value for the next day ± offset.
import { append } from './log.mjs';
import { stopFrom, ruleSpec, STOP_DEFAULT } from './rules.mjs';
import { isOrderLocked as lockedAt, inPause } from './calendar.mjs';

export const TYPES = ['market', 'limit', 'stop', 'stopLimit', 'line'];
// validity when none is given: 10 candles. There is no "until cancelled": every order ends with its contract at the
// latest ({ days: null } = until the contract ends) and has to be placed again in the next one.
export const DEFAULT_VALIDITY = { days: 10 };
const EPS = 1e-9;
// practice accounts have no lock window: their clock stands still until the next candle is asked for
const isOrderLocked = (state, now, opt) => !state.params?.practice && lockedAt(now, opt);

// value of a line { p, m, e, log } on bar j (log: p and m in ln units)
export const linePrice = (l, j) => l.log ? Math.exp(l.p - l.m * (l.e - j)) : l.p - l.m * (l.e - j);

// the order's price on the bar it is checked against: for a line order its current price, else the order price
export function check(order, bar) {
  const buy = order.side === 'buy', { o, h, l } = bar;
  const stopHit = p => buy ? (o >= p - EPS ? o : h >= p - EPS ? p : null) : (o <= p + EPS ? o : l <= p + EPS ? p : null);
  const limitHit = p => buy ? (o <= p + EPS ? o : l <= p + EPS ? p : null) : (o >= p - EPS ? o : h >= p - EPS ? p : null);
  switch (order.type) {
    case 'market': return { price: o };
    case 'limit': { const p = limitHit(order.price); return p == null ? null : { price: p }; }
    case 'stop': case 'line': { const p = stopHit(order.price); return p == null ? null : { price: p }; }
    case 'stopLimit': {
      if (order.triggered) { const p = limitHit(order.limit); return p == null ? null : { price: p }; }
      const t = stopHit(order.price);
      if (t == null) return null;
      // triggered: fills at once if the trigger price is within the limit, else it stands as a limit from the next bar
      return (buy ? t <= order.limit + EPS : t >= order.limit - EPS) ? { price: t } : { trigger: true };
    }
    default: throw new Error(`unbekannter Ordertyp ${order.type}`);
  }
}

// checks an order before it is placed: fields per type, quantity in steps of 0.01, market of the account
export function validate(order, state) {
  const o = order;
  if (!state.legs[o.market]) throw new Error(`Markt ${o.market} gehört nicht zu diesem Konto`);
  if (o.side !== 'buy' && o.side !== 'sell') throw new Error('Seite muss Kauf oder Verkauf sein');
  if (!TYPES.includes(o.type)) throw new Error(`unbekannter Ordertyp ${o.type}`);
  if (!(o.qty > 0) || Math.abs(o.qty * 100 - Math.round(o.qty * 100)) > 1e-6) throw new Error('Menge muss positiv sein, in Schritten von 0,01 Kontrakten');
  if (['limit', 'stop', 'stopLimit'].includes(o.type) && !(o.price > 0)) throw new Error('Preis fehlt');
  if (o.type === 'stopLimit' && !(o.limit > 0)) throw new Error('Limit fehlt');
  if (o.type === 'line' && !(o.line && Number.isFinite(o.line.p) && Number.isFinite(o.line.m) && Number.isInteger(o.line.e))) throw new Error('Linie fehlt');
  // entry orders need a protective stop on the losing side (phase 7); rule can be switched off per session
  if (o.role === 'entry' && state.params?.requireStop !== false) {
    if (!(o.protect > 0)) throw new Error('Einstieg nur mit Schutz-Stop');
    const ref = o.type === 'stopLimit' ? o.limit : o.price;
    if (ref > 0 && o.side === 'buy' && !(o.protect < ref)) throw new Error('Schutz-Stop muss beim Kauf unter dem Einstieg liegen');
    if (ref > 0 && o.side === 'sell' && !(o.protect > ref)) throw new Error('Schutz-Stop muss beim Verkauf über dem Einstieg liegen');
  }
  const v = o.validity ?? DEFAULT_VALIDITY;
  if (v.days != null && !(Number.isInteger(v.days) && v.days >= 1)) throw new Error('Gültigkeit: mindestens ein Handelstag');
}

// price of a line order for the bar after `day`: the line's value ± offset in ticks (buy above, sell below the line)
export function linePriceFor(order, day, tick) {
  const off = (order.offset ?? 0) * tick * (order.side === 'buy' ? 1 : -1);
  return linePrice(order.line, day + 1) + off;
}

// new order: checks the lock window and the fields, then appends order.place. validity { days: n } = valid for the next
// n candles of its market (1 = only the next one), { days: null } = until the contract ends; no validity = 10 candles.
// The contract end itself is enforced by the session (contractEnds), for every order.
export async function placeOrder(events, state, { order, now, holidays = [], bars = null, rolls = null }) {
  if (isOrderLocked(state, now, { holidays })) throw new Error('Ordereingabe gesperrt (15:30–22:30)');
  if (state.orders[order.id] || state.stash[order.id]) throw new Error(`Order ${order.id} gibt es schon`);
  validate(order, state);
  if (bars && order.role === 'entry' && entryClosed(state, order.market, bars, rolls)) throw new Error('Kein Einstieg mehr: Der Kontrakt läuft aus. Ab seiner letzten Kerze geht es im neuen Kontrakt weiter');
  const leg = state.legs[order.market], v = order.validity ?? DEFAULT_VALIDITY;
  const data = { ...order, validity: v, placedDay: leg.day, expires: v.days == null ? null : leg.day + v.days };
  if (order.type === 'line') data.price = linePriceFor(order, leg.day, leg.tick ?? 0);
  return append(events, { session: events[0].session, ts: now.toISOString(), type: 'order.place', data });
}

export async function modifyOrder(events, state, { id, changes, now, holidays = [] }) {
  if (isOrderLocked(state, now, { holidays })) throw new Error('Orderänderung gesperrt (15:30–22:30)');
  const cur = state.orders[id] ?? state.stash[id];
  if (!cur) throw new Error(`Order ${id} gibt es nicht`);
  const { id: _, market, side, ...rest } = changes;
  validate({ ...cur, ...rest }, state);
  return append(events, { session: events[0].session, ts: now.toISOString(), type: 'order.modify', data: { id, ...rest } });
}

export async function cancelOrder(events, state, { id, now, holidays = [] }) {
  if (isOrderLocked(state, now, { holidays })) throw new Error('Orderlöschung gesperrt (15:30–22:30)');
  if (!state.orders[id] && !state.stash[id]) throw new Error(`Order ${id} gibt es nicht`);
  return append(events, { session: events[0].session, ts: now.toISOString(), type: 'order.cancel', data: { id, reason: 'vom Nutzer' } });
}

// what one bar does to the standing orders of a market: [{ type, data }] in order — fills, OCO cancels, stop-limit
// triggers. Fills at the open come first, else in the order the orders were placed. Exits only reduce: they fill at
// most the open position and never open one on the other side.
export function processBar(state, market, bar, { fee = 0 } = {}) {
  const out = [], mine = Object.values(state.orders).filter(o => o.market === market);
  const atOpen = x => x.r.price === bar.o ? 0 : 1;
  const hits = mine.map(o => ({ o, r: check(o, bar) })).filter(x => x.r).sort((a, b) => atOpen(a) - atOpen(b));
  let pos = state.legs[market]?.position?.qty ?? 0;
  const done = new Set();
  // OCO: per group only the hit nearest to the open fills
  const best = new Map();
  for (const x of hits) if (x.o.oco && x.r.price != null) {
    const b = best.get(x.o.oco);
    if (!b || Math.abs(x.r.price - bar.o) < Math.abs(b.r.price - bar.o)) best.set(x.o.oco, x);
  }
  for (const x of hits) {
    const { o, r } = x;
    if (done.has(o.id)) continue;
    if (o.oco && r.price != null && best.get(o.oco) !== x) continue;
    if (r.trigger) { out.push({ type: 'order.modify', data: { id: o.id, triggered: true, auto: true } }); continue; }
    const sign = o.side === 'buy' ? 1 : -1, qty = o.role === 'exit' ? Math.min(o.qty, Math.max(0, -sign * pos)) : o.qty;
    if (qty < EPS) continue; // an exit without a position to close
    const fd = { market, orderId: o.id, side: o.side, qty, price: r.price, fee: fee * qty };
    if (bar.f != null) fd.f = bar.f;
    out.push({ type: 'fill', data: fd });
    done.add(o.id); pos += sign * qty;
    // entry with a protective stop: the stop goes in as an exit until the contract ends; if this same candle also
    // reaches it, it counts as hit (daily bars do not tell the order of high and low: the careful assumption)
    if (o.protect != null) {
      const side = o.side === 'buy' ? 'sell' : 'buy', id = `${o.id}-s`;
      out.push({ type: 'order.place', data: { id, market, side, type: 'stop', price: o.protect, qty: o.qty, role: 'exit',
        parent: o.id, auto: true, validity: { days: null }, placedDay: state.legs[market]?.day ?? null, expires: null } });
      const hit = side === 'sell' ? bar.l <= o.protect + EPS : bar.h >= o.protect - EPS;
      if (hit) {
        const px = side === 'sell' ? Math.min(o.protect, r.price) : Math.max(o.protect, r.price), sd = { market, orderId: id, side, qty: o.qty, price: px, fee: fee * o.qty, reason: 'gleiche Kerze' };
        if (bar.f != null) sd.f = bar.f;
        out.push({ type: 'fill', data: sd }); pos -= sign * o.qty;
      }
    }
    if (o.oco) for (const p of mine) if (p.oco === o.oco && p.id !== o.id && !done.has(p.id)) {
      out.push({ type: 'order.cancel', data: { id: p.id, reason: 'OCO' } }); done.add(p.id);
    }
  }
  return out;
}

// the market is flat after a fill: standing exits (protective stops, targets) have nothing left to close and end
export const exitsWhenFlat = (state, market) => Math.abs(state.legs[market].position.qty) > EPS ? []
  : [...Object.values(state.orders), ...Object.values(state.stash)].filter(o => o.market === market && o.role === 'exit')
    .map(o => ({ type: 'order.autocancel', data: { id: o.id, reason: 'Position geschlossen' } }));

// after a candle on bar `day`: expired orders are cancelled, line orders move to the line's value for the next day
export function afterBar(state, market, day) {
  const out = [], tick = state.legs[market].tick ?? 0;
  for (const o of Object.values(state.orders)) {
    if (o.market !== market) continue;
    if (o.expires != null && day >= o.expires) { out.push({ type: 'order.cancel', data: { id: o.id, reason: 'abgelaufen' } }); continue; }
    if (o.type === 'line') out.push({ type: 'order.modify', data: { id: o.id, price: linePriceFor(o, day, tick), auto: true } });
  }
  return out;
}

// rolls: [[first date of the contract, from, to, factor], ...]. True when a new contract starts after bar i, up to and
// including bar j (j may lie beyond skipped pause days).
export function rollBetween(bars, rolls, i, j) {
  if (!rolls?.length || j <= i) return false;
  const a = bars[i].d, b = bars[j].d;
  return rolls.some(r => r[0] > a && r[0] <= b);
}

// stop price of the automatic exit after bar i (rules.mjs; default: bar by bar)
export const trailStop = (bars, i, side, tick = 0, rule = STOP_DEFAULT) => stopFrom(rule, bars, i, side, tick);
// rule of a market: chosen with the switch, else the account's (params.exits.rule), else the default
export const exitRule = (state, market) => state.autoExit?.[market]?.id ? state.autoExit[market] : state.params?.exits?.rule ?? STOP_DEFAULT;
// is the market on automatic exit after bar `day`? 'user' (switched on) or 'contract' (the last EXIT_DAYS candles of the
// contract, or params.exits.days, without the decision to roll), else null
export const EXIT_DAYS = 3;
export function autoExitReason(state, market, bars, rolls) {
  const leg = state.legs[market];
  if (!leg.position.qty) return null;
  if (state.autoExit?.[market]) return 'user';
  return !state.rollPlan?.[market] && lastCandles(bars, rolls, leg.day, exitDays(state)) ? 'contract' : null;
}
export const exitDays = state => state.params?.exits?.days ?? EXIT_DAYS;
// would an order placed after bar `day` meet one of the last n candles of a contract that is followed by another?
export const lastCandles = (bars, rolls, day, n = EXIT_DAYS) =>
  day + 1 < bars.length && (rolls ?? []).some(r => r[0] > bars[day + 1].d) && candlesToContractEnd(bars, rolls, day) <= n;
// no entries in those candles, whether or not a position is to be rolled: standing entry orders end, new ones are refused
export const entryClosed = (state, market, bars, rolls) => lastCandles(bars, rolls, state.legs[market].day, exitDays(state));
export const entriesEnd = (state, market, bars, rolls) => !entryClosed(state, market, bars, rolls) ? []
  : [...Object.values(state.orders), ...Object.values(state.stash)].filter(o => o.market === market && o.role === 'entry')
    .map(o => ({ type: 'order.autocancel', data: { id: o.id, reason: 'Kontrakt läuft aus' } }));
// what the automatic exit does after a candle: tighten the protective stops, or place one when the position has none
export function autoExitSteps(state, market, bars, rolls) {
  const why = autoExitReason(state, market, bars, rolls), leg = state.legs[market], q = leg.position.qty;
  if (!why) return [];
  const long = q > 0, px = trailStop(bars, leg.day, long ? 'long' : 'short', leg.tick ?? 0, exitRule(state, market));
  if (px == null) return [];
  const stops = Object.values(state.orders).filter(o => o.market === market && o.auto && o.role === 'exit' && o.type === 'stop');
  if (!stops.length) return px > 0 ? [{ type: 'order.place', data: { id: `${market}-${leg.day}-s`, market, side: long ? 'sell' : 'buy', type: 'stop', price: px, qty: Math.abs(q),
    role: 'exit', parent: 'auto', auto: true, validity: { days: null }, placedDay: leg.day, expires: null } }] : [];
  return stops.filter(o => long ? px > o.price + EPS : px < o.price - EPS)
    .map(o => ({ type: 'order.modify', data: { id: o.id, price: px, auto: true, trail: why, ...(why === 'contract' ? { before: o.before ?? o.price } : {}) } }));
}
// the player switches the automatic exit on or off; switched on it works at once. Returns the new events.
export async function setAutoExit(events, state, { market, on, rule = null, bars, rolls, now, holidays = [] }) {
  if (isOrderLocked(state, now, { holidays })) throw new Error('Orderänderung gesperrt (15:30–22:30)');
  if (!state.legs[market]?.position.qty) throw new Error(`Keine Position in ${market}`);
  const base = { session: events[0].session, ts: now.toISOString() }, ev = [...events], spec = on ? ruleSpec('stop', rule ?? exitRule(state, market)) : null;
  ev.push(await append(ev, { ...base, type: 'exit.auto', data: { market, on: !!on, ...(spec ? { rule: spec } : {}) } }));
  if (on) for (const x of autoExitSteps({ ...state, autoExit: { ...state.autoExit, [market]: spec } }, market, bars, rolls)) ev.push(await append(ev, { ...base, ...x }));
  return ev.slice(events.length);
}

// the last candle before a roll, at its close. An open position is only rolled when the player has decided so (costs:
// fee out and in; its protective stop goes along), else it is closed. Every other order of the market, standing or
// parked, ends with its contract. bar: { c, f }.
export function contractEnds(state, market, bar = null, { fee = 0 } = {}) {
  const out = [], q = state.legs[market].position.qty, open = bar && Math.abs(q) > EPS, rolled = open && !!state.rollPlan?.[market];
  const f = bar?.f != null ? { f: bar.f } : {};
  if (rolled) out.push({ type: 'position.roll', data: { market, qty: q, price: bar.c, ...f, fee: 2 * fee * Math.abs(q) } });
  else if (open) out.push({ type: 'fill', data: { market, orderId: null, side: q > 0 ? 'sell' : 'buy', qty: Math.abs(q), price: bar.c, ...f, fee: fee * Math.abs(q), reason: 'Kontraktende' } });
  return [...out, ...[...Object.values(state.orders), ...Object.values(state.stash)].filter(o => o.market === market && !(rolled && o.auto && o.parent))
    .map(o => ({ type: 'order.autocancel', data: { id: o.id, reason: 'Kontraktende' } }))];
}

// the player's decision for an open position: roll at the contract end or not
export async function planRoll(events, state, { market, on, now, holidays = [] }) {
  if (isOrderLocked(state, now, { holidays })) throw new Error('Rollen gesperrt (15:30–22:30)');
  if (!state.legs[market]?.position.qty) throw new Error(`Keine Position in ${market} zum Rollen`);
  return append(events, { session: events[0].session, ts: now.toISOString(), type: 'roll.plan', data: { market, on: !!on } });
}

// candles an order placed after bar `day` can still see: from the next bar up to the last bar of that bar's contract
// (days of the holiday pause are skipped in the game and not counted)
export function candlesToContractEnd(bars, rolls, day) {
  if (day + 1 >= bars.length) return 0;
  const start = bars[day + 1].d, next = (rolls ?? []).find(r => r[0] > start);
  let n = 0;
  for (let k = day + 1; k < bars.length && (!next || bars[k].d < next[0]); k++) if (!inPause(bars[k].d)) n++;
  return n;
}
