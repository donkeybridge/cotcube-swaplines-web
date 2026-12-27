// Schema upcasters: lift stored events to the current version in memory; stored events stay untouched.
// v1 -> v2: session.start data.capital renamed to data.startCapital; fill data.fee became mandatory (default 0).
// v2 -> v3: a session became an account with several markets (legs). The single market of a v2 session becomes the
// only leg; events that concern a market carry it (`market`); checkpoint states get per-market legs.
import { SCHEMA } from './log.mjs';

export const CURRENT = SCHEMA;
const MARKET_EVENTS = new Set(['order.place', 'fill', 'day.settle', 'pause.skip']);

function legacyState(st, market) {
  const { position, mark, day, multiplier, orders, stash, ...rest } = st;
  const tag = os => Object.fromEntries(Object.entries(os ?? {}).map(([k, o]) => [k, { market, ...o }]));
  return { ...rest, orders: tag(orders), stash: tag(stash), params: { legacy: true }, marginCall: null,
    legs: { [market]: { market, day, mark, factor: null, multiplier, tick: null, marginPct: null, position: { ...position } } } };
}

const UP = {
  1: ev => {
    const data = { ...ev.data };
    if (ev.type === 'session.start' && 'capital' in data) { data.startCapital = data.capital; delete data.capital; }
    if (ev.type === 'fill' && data.fee == null) data.fee = 0;
    return { ...ev, v: 2, data };
  },
  2: (ev, ctx) => {
    let data = { ...ev.data };
    if (ev.type === 'session.start') {
      const { market, asOf, multiplier, tick, ...rest } = data;
      ctx.market = market;
      data = { ...rest, params: { legacy: true }, legs: [{ market, asOf, multiplier, tick, marginPct: null }] };
    } else if (MARKET_EVENTS.has(ev.type) && data.market == null) data.market = ctx.market;
    else if (ev.type === 'checkpoint') data = { state: legacyState(data.state, ctx.market ?? data.state.market) };
    return { ...ev, v: 3, data };
  },
};

// ctx carries what later events of the same chain need from earlier ones (the v2 market)
export function upcast(ev, ctx = {}) {
  if (ev.v > CURRENT) throw new Error(`Version ${ev.v} ist neuer als diese Fassung (${CURRENT}); bitte aktualisieren`);
  let out = ev;
  while (out.v < CURRENT) {
    const step = UP[out.v];
    if (!step) throw new Error(`keine Migration für Version ${out.v}`);
    out = step(out, ctx);
  }
  return out;
}
export const upcastAll = events => { const ctx = {}; return events.map(e => upcast(e, ctx)); };
