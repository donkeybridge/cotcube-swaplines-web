// Account state from the event log: one account (shared cash) with several markets (legs), one net position per
// market, orders, stash, per-market day and mark, margin and margin call.
import { upcastAll } from './migrate.mjs';
import { append } from './log.mjs';

export const emptyState = () => ({ started: false, cash: 0, legs: {}, orders: {}, stash: {}, ruleset: null, params: null,
  marginCall: null, log: { autocancelled: [] }, replayed: 0 });
const EPS = 1e-9;

// P&L in nominal $ from ruleset 2 on (phase 7): adjusted price difference / adjustment factor of the fill (or of the
// last candle). Ruleset 1 counted adjusted points × multiplier; old logs keep that, their checkpoints hold it.
export const nominal = s => (s.ruleset ?? 1) >= 2;
const fillFactor = (s, leg, d) => nominal(s) ? d.f ?? leg.factor ?? 1 : 1;

const newLeg = l => ({ market: l.market, day: l.asOf.i, mark: null, factor: null, multiplier: l.multiplier, tick: l.tick,
  marginPct: l.marginPct ?? null, position: { qty: 0, avg: 0 } });
function legOf(s, market) {
  const leg = s.legs[market];
  if (!leg) throw new Error(`Markt ${market} gehört nicht zu dieser Sitzung`);
  return leg;
}

export function apply(s, ev) {
  const d = ev.data;
  if (!s.started && ev.type !== 'session.start' && ev.type !== 'checkpoint') throw new Error(`${ev.type} vor session.start`);
  switch (ev.type) {
    case 'session.start':
      return { ...emptyState(), started: true, cash: d.startCapital, ruleset: d.ruleset, params: d.params ?? null,
        legs: Object.fromEntries(d.legs.map(l => [l.market, newLeg(l)])) };
    case 'order.place': legOf(s, d.market); s.orders[d.id] = { ...d }; break;
    case 'order.modify': {
      const { id, ...rest } = d;
      if (s.orders[id]) { if (!d.auto && d.price != null) delete s.orders[id].before; Object.assign(s.orders[id], rest); } else if (s.stash[id]) Object.assign(s.stash[id], rest);
      break;
    }
    case 'order.cancel': delete s.orders[d.id]; break;
    case 'order.autocancel': delete s.orders[d.id]; delete s.stash[d.id]; s.log.autocancelled.push(d.id); break;
    case 'order.stash': if (s.orders[d.id]) { s.stash[d.id] = s.orders[d.id]; delete s.orders[d.id]; } break;
    case 'order.restore': if (s.stash[d.id]) { s.orders[d.id] = s.stash[d.id]; delete s.stash[d.id]; } break;
    case 'fill': {
      const leg = legOf(s, d.market), p = leg.position, signed = d.side === 'buy' ? d.qty : -d.qty;
      if (p.qty === 0 || Math.sign(p.qty) === Math.sign(signed)) {
        const q = p.qty + signed;
        p.avg = (p.avg * Math.abs(p.qty) + d.price * Math.abs(signed)) / Math.abs(q); p.qty = q;
      } else {
        const closing = Math.min(Math.abs(signed), Math.abs(p.qty));
        s.cash += (d.price - p.avg) / fillFactor(s, leg, d) * closing * Math.sign(p.qty) * leg.multiplier;
        const q = p.qty + signed;
        if (Math.abs(q) < EPS) { p.qty = 0; p.avg = 0; }
        else if (Math.sign(q) !== Math.sign(p.qty)) { p.qty = q; p.avg = d.price; }
        else p.qty = q;
        if (!p.qty) { if (s.rollPlan) delete s.rollPlan[d.market]; if (s.autoExit) delete s.autoExit[d.market]; }
      }
      s.cash -= d.fee;
      const o = d.orderId != null ? s.orders[d.orderId] : null;
      if (o) { o.qty -= d.qty; if (o.qty < EPS) delete s.orders[d.orderId]; }
      break;
    }
    case 'day.settle': { const leg = legOf(s, d.market); leg.day = d.i; leg.mark = d.bar.c; leg.factor = d.bar.f ?? null; break; }
    case 'pause.skip': legOf(s, d.market).day = d.to; break;
    // the player's decision to roll at the contract end (on: false takes it back)
    // rolling puts a stop that was only tightened because of the contract end (`before`) back where it was
    case 'roll.plan':
      legOf(s, d.market); s.rollPlan ??= {};
      if (d.on) {
        s.rollPlan[d.market] = true;
        for (const o of Object.values(s.orders)) if (o.market === d.market && o.before != null) { o.price = o.before; delete o.before; }
      } else delete s.rollPlan[d.market];
      break;
    // automatic exit bar by bar for the open position, on or off
    case 'exit.auto': legOf(s, d.market); s.autoExit ??= {}; if (d.on) s.autoExit[d.market] = d.rule ?? true; else delete s.autoExit[d.market]; break;
    // out of the old contract and into the new one at the last close: the P&L so far is realised with the old factor
    case 'position.roll': {
      const leg = legOf(s, d.market), p = leg.position;
      s.cash += (d.price - p.avg) / fillFactor(s, leg, d) * p.qty * leg.multiplier - d.fee;
      p.avg = d.price; if (s.rollPlan) delete s.rollPlan[d.market];
      break;
    }
    case 'ruleset.change': s.ruleset = d.to; break;
    case 'margin.call': s.marginCall = { since: ev.ts, equity: d.equity, maintenance: d.maintenance }; break;
    case 'margin.clear': s.marginCall = null; break;
    case 'checkpoint': return { ...structuredClone(d.state), started: true, log: { autocancelled: [...(d.state.log?.autocancelled ?? [])] }, replayed: 0 };
    default: throw new Error(`unbekannter Typ ${ev.type}`);
  }
  return s;
}

// unrealized P&L of one leg at price px (default: its mark); from ruleset 2 in nominal $ (difference / factor)
const openPnl = (s, leg, px = leg.mark) => px == null ? 0 : (px - leg.position.avg) / (nominal(s) ? leg.factor || 1 : 1) * leg.position.qty * leg.multiplier;
export const equity = (s, prices = {}) => s.cash + Object.values(s.legs).reduce((sum, l) => sum + openPnl(s, l, prices[l.market] ?? l.mark), 0);

// initial margin: |qty| × nominal price (adjusted price / adjustment factor) × multiplier × margin share; legs without
// a margin share or a price count 0. Maintenance = initial × params.marginCall.maintenance (default 0.9).
export function margin(s, prices = {}) {
  let initial = 0;
  for (const l of Object.values(s.legs)) {
    const px = prices[l.market] ?? l.mark;
    if (!l.position.qty || px == null || l.marginPct == null) continue;
    initial += Math.abs(l.position.qty) * (px / (l.factor || 1)) * l.multiplier * l.marginPct / 100;
  }
  const share = s.params?.marginCall?.maintenance ?? 0.9;
  return { initial, maintenance: initial * share };
}

// state from a chain: start at the last checkpoint (unless disabled), then replay the rest
export async function replay(events, { useCheckpoints = true } = {}) {
  const up = upcastAll(events);
  let from = 0;
  if (useCheckpoints) { const k = up.findLastIndex(e => e.type === 'checkpoint'); if (k >= 0) from = k; }
  let s = emptyState();
  if (from > 0) s = apply(s, up[from]);
  for (let k = from > 0 ? from + 1 : 0; k < up.length; k++) { s = apply(s, up[k]); s.replayed++; }
  return s;
}

const snapshot = s => { const { replayed, ...rest } = s; return structuredClone(rest); };

// a checkpoint is due when ts lies in a later month than the last checkpoint (or the session start)
export function checkpointDue(events, ts) {
  const ref = events.findLast(e => e.type === 'checkpoint') ?? events.find(e => e.type === 'session.start');
  return !!ref && ts.slice(0, 7) > ref.ts.slice(0, 7);
}
export async function checkpointEvent(events, ts) {
  const s = await replay(events);
  return append(events, { session: events[0].session, ts, type: 'checkpoint', data: { state: snapshot(s) } });
}
// after loading an old log: append a checkpoint in the current version so later loads need no replay of the past
export async function migrateWithCheckpoint(events, ts) {
  const checkpoint = await checkpointEvent(events, ts);
  return { events: [...events, checkpoint], checkpoint };
}
