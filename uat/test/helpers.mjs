// Shared test helpers: build a small but complete session log through the public API.
import { append } from '../core/log.mjs';

export const T0 = Date.parse('2027-01-04T08:00:00Z');
export const ts = (day, h = 8) => new Date(T0 + day * 86400000 + (h - 8) * 3600000).toISOString();

// a session with start, orders, stash/restore, fills (open, add, partial close, reverse), settlements, pause
export async function sampleLog(session = 's1') {
  const ev = [];
  const add = async (day, type, data) => ev.push(await append(ev, { session, ts: ts(day), type, data }));
  await add(0, 'session.start', { startCapital: 50000, ruleset: 1, data: 'v2-rolls', params: {}, legs: [{ market: 'GC', asOf: { i: 3000, d: '2012-11-02' }, multiplier: 100, tick: 0.1, marginPct: 6 }] });
  await add(0, 'order.place', { market: 'GC', id: 'o1', side: 'buy', type: 'stop', qty: 0.5, price: 1700, validity: { until: 1 } });
  await add(0, 'order.place', { market: 'GC', id: 'o2', side: 'sell', type: 'stop', qty: 0.5, price: 1650, validity: { until: null } });
  await add(1, 'day.settle', { market: 'GC', i: 3001, bar: { o: 1695, h: 1712, l: 1690, c: 1708, f: 1.2 } });
  await add(1, 'fill', { market: 'GC', orderId: 'o1', side: 'buy', qty: 0.5, price: 1700, fee: 2.5 });
  await add(1, 'order.modify', { id: 'o2', price: 1680 });
  await add(2, 'order.stash', { id: 'o2' });
  await add(2, 'order.place', { market: 'GC', id: 'o3', side: 'buy', type: 'limit', qty: 0.25, price: 1702, validity: { until: 3 } });
  await add(2, 'day.settle', { market: 'GC', i: 3002, bar: { o: 1708, h: 1715, l: 1701, c: 1712, f: 1.2 } });
  await add(2, 'fill', { market: 'GC', orderId: 'o3', side: 'buy', qty: 0.25, price: 1702, fee: 1.25 });
  await add(3, 'order.restore', { id: 'o2' });
  await add(3, 'order.place', { market: 'GC', id: 'o4', side: 'sell', type: 'market', qty: 0.3, price: null, validity: { until: 3 } });
  await add(3, 'day.settle', { market: 'GC', i: 3003, bar: { o: 1720, h: 1725, l: 1700, c: 1705, f: 1.2 } });
  await add(3, 'fill', { market: 'GC', orderId: 'o4', side: 'sell', qty: 0.3, price: 1720, fee: 1.5 });
  await add(4, 'order.autocancel', { id: 'o2', reason: 'Spielpause' });
  await add(4, 'pause.skip', { market: 'GC', from: 3004, to: 3009 });
  await add(4, 'day.settle', { market: 'GC', i: 3010, bar: { o: 1690, h: 1695, l: 1660, c: 1670, f: 1.2 } });
  await add(5, 'order.place', { market: 'GC', id: 'o5', side: 'sell', type: 'market', qty: 1, price: null, validity: { until: 5 } });
  await add(5, 'fill', { market: 'GC', orderId: 'o5', side: 'sell', qty: 1, price: 1668, fee: 5 });
  await add(5, 'day.settle', { market: 'GC', i: 3011, bar: { o: 1668, h: 1672, l: 1650, c: 1655, f: 1.2 } });
  return ev;
}

// expected account after sampleLog (multiplier 100):
// buy 0.5 @1700, buy 0.25 @1702 -> long 0.75 avg 1700.6667; sell 0.3 @1720 realizes (1720-1700.6667)*0.3*100 = 580
// sell 1 @1668: closes 0.45 long -> (1668-1700.6667)*0.45*100 = -1470, opens short 0.55 @1668
// fees 2.5+1.25+1.5+5 = 10.25; cash = 50000 + 580 - 1470 - 10.25 = 49099.75
// mark 1655: short 0.55 -> unrealized (1668-1655)*0.55*100 = 715; equity 49814.75
export const EXPECTED = { cash: 49099.75, qty: -0.55, avg: 1668, equity: 49814.75, day: 3011 };
// the one market of sampleLog
export const gc = s => s.legs.GC;
export const close = (a, b, eps = 1e-6) => Math.abs(a - b) < eps;
