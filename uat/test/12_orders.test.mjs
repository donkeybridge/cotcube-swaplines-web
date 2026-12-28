// 12. Orders: fill rule against one bar (market, limit, stop, stop-limit, line), OCO, validity, lock window, and
// orders processed by sync with each new candle (fills before the candle, expiry and line moves after it).
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { check, validate, placeOrder, modifyOrder, cancelOrder, processBar, afterBar, linePrice, candlesToContractEnd, rollBetween } from '../core/orders.mjs';
import { sync, DEFAULT_PARAMS } from '../core/session.mjs';
import { append } from '../core/log.mjs';
import { replay } from '../core/state.mjs';

const bar = { o: 100, h: 105, l: 95, c: 102 };
const at = s => new Date(s);
const FREE = at('2027-03-01T10:00:00+01:00'), LOCKED = at('2027-03-01T16:00:00+01:00');

describe('Füllregel gegen einen Balken', () => {
  const t = (o, b = bar) => check({ side: 'buy', ...o }, b);
  it('Market zum Open', () => {
    assert.deepEqual(t({ type: 'market' }), { price: 100 });
  });
  it('Limit-Kauf: zum Limit, bei Eröffnung darunter zum Open, sonst nicht', () => {
    assert.deepEqual(t({ type: 'limit', price: 97 }), { price: 97 });
    assert.deepEqual(t({ type: 'limit', price: 101 }), { price: 100 });
    assert.equal(t({ type: 'limit', price: 94 }), null);
  });
  it('Stop-Kauf: zum Stop, bei Lücke darüber zum Open, sonst nicht', () => {
    assert.deepEqual(t({ type: 'stop', price: 103 }), { price: 103 });
    assert.deepEqual(t({ type: 'stop', price: 99 }), { price: 100 });
    assert.equal(t({ type: 'stop', price: 106 }), null);
  });
  it('Verkauf spiegelbildlich', () => {
    assert.deepEqual(check({ side: 'sell', type: 'stop', price: 97 }, bar), { price: 97 });
    assert.deepEqual(check({ side: 'sell', type: 'stop', price: 101 }, bar), { price: 100 });
    assert.deepEqual(check({ side: 'sell', type: 'limit', price: 104 }, bar), { price: 104 });
    assert.equal(check({ side: 'sell', type: 'limit', price: 106 }, bar), null);
  });
  it('Stop-Limit: ausgelöst und im Limit → Füllung; ausgelöst jenseits des Limits → steht als Limit', () => {
    assert.deepEqual(t({ type: 'stopLimit', price: 103, limit: 104 }), { price: 103 });
    assert.deepEqual(t({ type: 'stopLimit', price: 99, limit: 99.5 }), { trigger: true }); // Lücke: Open 100 > Limit
    assert.deepEqual(t({ type: 'stopLimit', price: 99, limit: 99.5, triggered: true }), { price: 99.5 });
  });
  it('Swapline-Order wirkt wie ein Stop zum aktuellen Linienpreis', () => {
    assert.deepEqual(t({ type: 'line', price: 104 }), { price: 104 });
  });
});

describe('Prüfung beim Aufgeben', () => {
  const state = { legs: { GC: { day: 10, tick: 0.1 } }, orders: {}, stash: {} };
  const ok = { market: 'GC', side: 'buy', type: 'stop', qty: 1, price: 100 };
  it('gültige Order geht durch', () => assert.doesNotThrow(() => validate(ok, state)));
  it('Menge nur in Schritten von 0,01', () => {
    assert.doesNotThrow(() => validate({ ...ok, qty: 0.37 }, state));
    assert.throws(() => validate({ ...ok, qty: 0.375 }, state), /0,01/);
    assert.throws(() => validate({ ...ok, qty: 0 }, state), /Menge/);
  });
  it('fremder Markt, fehlender Preis, Stop-Limit ohne Limit werden abgelehnt', () => {
    assert.throws(() => validate({ ...ok, market: 'CL' }, state), /Markt/);
    assert.throws(() => validate({ ...ok, price: undefined }, state), /Preis/);
    assert.throws(() => validate({ ...ok, type: 'stopLimit' }, state), /Limit/);
  });
});

describe('OCO und Ablauf', () => {
  const state = { legs: { GC: { day: 10, tick: 0.1 } }, stash: {}, orders: {
    t: { id: 't', market: 'GC', side: 'sell', type: 'limit', price: 104, qty: 1, oco: 'g' },
    s: { id: 's', market: 'GC', side: 'sell', type: 'stop', price: 96, qty: 1, oco: 'g' },
  } };
  it('beide im selben Balken getroffen: die näher am Open gewinnt, die andere wird gelöscht', () => {
    const out = processBar(state, 'GC', bar, { fee: 2.5 });
    assert.deepEqual(out.map(x => [x.type, x.data.orderId ?? x.data.id]), [['fill', 't'], ['order.cancel', 's']]);
    assert.equal(out[0].data.fee, 2.5);
  });
  it('nur eine getroffen: Füllung und Löschung der anderen', () => {
    const out = processBar(state, 'GC', { o: 100, h: 101, l: 95, c: 96 });
    assert.deepEqual(out.map(x => [x.type, x.data.orderId ?? x.data.id, x.data.reason]), [['fill', 's', undefined], ['order.cancel', 't', 'OCO']]);
  });
  it('Gültigkeit: nach der letzten gültigen Kerze gelöscht', () => {
    const st = { legs: { GC: { day: 12, tick: 0.1 } }, orders: { a: { id: 'a', market: 'GC', type: 'stop', expires: 12 }, b: { id: 'b', market: 'GC', type: 'stop', expires: null } } };
    assert.deepEqual(afterBar(st, 'GC', 12), [{ type: 'order.cancel', data: { id: 'a', reason: 'abgelaufen' } }]);
  });
  it('Swapline-Order: Preis rückt auf den Linienwert des nächsten Tages, plus Abstand', () => {
    const line = { p: 100, m: -0.5, e: 10, log: false }; // falling: 0.5 per day
    const st = { legs: { GC: { day: 12, tick: 0.1 } }, orders: { l: { id: 'l', market: 'GC', side: 'buy', type: 'line', line, offset: 2, expires: null } } };
    const [x] = afterBar(st, 'GC', 12);
    assert.equal(x.type, 'order.modify');
    assert.ok(Math.abs(x.data.price - (linePrice(line, 13) + 0.2)) < 1e-9);
    assert.equal(x.data.auto, true);
  });
});

// synthetic market: Mon–Fri bars, price steps up by 1 per day; a session with one market and a fixed start day
function makeBars() {
  const bars = [];
  for (let t = Date.parse('2014-01-01T12:00:00Z'), k = 0; t < Date.parse('2024-01-01T12:00:00Z'); t += 86400000) {
    const d = new Date(t), w = d.getUTCDay();
    if (w === 0 || w === 6) continue;
    const p = 100 + k; bars.push({ d: d.toISOString().slice(0, 10), o: p, h: p + 1, l: p - 1, c: p + 0.5 }); k++;
  }
  return bars;
}
const BARS = makeBars(), idx = d => BARS.findIndex(b => b.d === d);
const MK = { GC: { bars: BARS, rolls: [['2014-01-01', null, 'GCG14', 1]] } };
async function session() {
  const ev = [];
  ev.push(await append(ev, { session: 's', ts: FREE.toISOString(), type: 'session.start', data: {
    startCapital: 50000, ruleset: 1, data: 'v3', params: DEFAULT_PARAMS, holidays: ['DE'],
    legs: [{ market: 'GC', asOf: { i: idx('2018-03-05'), d: '2018-03-05' }, multiplier: 100, tick: 0.1, marginPct: 6 }] } }));
  return ev;
}

describe('Orders im Ablauf (sync)', () => {
  it('Aufgeben im Sperrfenster wird abgelehnt, außerhalb angenommen', async () => {
    const ev = await session(), s = await replay(ev);
    const order = { id: 'o1', market: 'GC', side: 'buy', type: 'market', qty: 1 };
    await assert.rejects(placeOrder(ev, s, { order, now: LOCKED }), /gesperrt/);
    const e = await placeOrder(ev, s, { order, now: FREE });
    assert.equal(e.type, 'order.place');
    assert.deepEqual(e.data.validity, { days: 10 }, 'ohne Angabe: 10 Handelstage');
    assert.equal(e.data.expires, s.legs.GC.day + 10);
  });
  it('Market-Order wird mit der nächsten Kerze zum Open gefüllt, Gebühr je Kontrakt', async () => {
    let ev = await session();
    ev.push(await placeOrder(ev, await replay(ev), { order: { id: 'o1', market: 'GC', side: 'buy', type: 'market', qty: 2 }, now: FREE }));
    ev = await sync(ev, { markets: MK, now: at('2027-03-01T23:00:00+01:00') });
    const fill = ev.find(e => e.type === 'fill');
    const b = BARS[idx('2018-03-06')];
    assert.deepEqual({ price: fill.data.price, qty: fill.data.qty, fee: fill.data.fee }, { price: b.o, qty: 2, fee: 5 });
    assert.ok(ev.indexOf(fill) < ev.findIndex(e => e.type === 'day.settle'), 'Füllung vor der Kerze');
    const s = await replay(ev);
    assert.equal(s.legs.GC.position.qty, 2);
    assert.deepEqual(Object.keys(s.orders), []);
    assert.equal(s.cash, 50000 - 5);
  });
  it('Stop für 1 Handelstag, nicht erreicht → nach der Kerze abgelaufen', async () => {
    let ev = await session();
    ev.push(await placeOrder(ev, await replay(ev), { order: { id: 'o1', market: 'GC', side: 'buy', type: 'stop', qty: 1, price: 99999, validity: { days: 1 } }, now: FREE }));
    ev = await sync(ev, { markets: MK, now: at('2027-03-02T23:00:00+01:00') });
    const c = ev.find(e => e.type === 'order.cancel');
    assert.deepEqual(c.data, { id: 'o1', reason: 'abgelaufen' });
    assert.ok(ev.indexOf(c) > ev.findIndex(e => e.type === 'day.settle'));
    assert.equal(ev.filter(e => e.type === 'order.cancel').length, 1);
  });
  it('Einstieg mit OCO-Ausstieg (Ziel und Stop): Ziel getroffen, Stop gelöscht, Gewinn gebucht', async () => {
    let ev = await session();
    const add = async order => ev.push(await placeOrder(ev, await replay(ev), { order, now: FREE }));
    const p0 = BARS[idx('2018-03-06')].o;
    await add({ id: 'in', market: 'GC', side: 'buy', type: 'market', qty: 1 });
    await add({ id: 'tp', market: 'GC', side: 'sell', type: 'limit', qty: 1, price: p0 + 2.5, oco: 'x' });
    await add({ id: 'sl', market: 'GC', side: 'sell', type: 'stop', qty: 1, price: p0 - 5, oco: 'x' });
    ev = await sync(ev, { markets: MK, now: at('2027-03-05T23:00:00+01:00') });
    const s = await replay(ev);
    assert.equal(s.legs.GC.position.qty, 0);
    assert.deepEqual(Object.keys(s.orders), []);
    assert.deepEqual(ev.find(e => e.type === 'order.cancel').data, { id: 'sl', reason: 'OCO' });
    assert.ok(Math.abs(s.cash - (50000 + 2.5 * 100 - 2 * 2.5)) < 1e-9, `cash ${s.cash}`);
  });
  it('Ändern und Löschen: im Sperrfenster abgelehnt, sonst protokolliert', async () => {
    let ev = await session();
    ev.push(await placeOrder(ev, await replay(ev), { order: { id: 'o1', market: 'GC', side: 'buy', type: 'stop', qty: 1, price: 99999 }, now: FREE }));
    await assert.rejects(modifyOrder(ev, await replay(ev), { id: 'o1', changes: { price: 99998 }, now: LOCKED }), /gesperrt/);
    ev.push(await modifyOrder(ev, await replay(ev), { id: 'o1', changes: { price: 99998 }, now: FREE }));
    assert.equal((await replay(ev)).orders.o1.price, 99998);
    ev.push(await cancelOrder(ev, await replay(ev), { id: 'o1', now: FREE }));
    assert.deepEqual(Object.keys((await replay(ev)).orders), []);
  });
});

describe('Gültigkeit: 10 Tage Voreinstellung, Ende mit dem Kontrakt', () => {
  // roll on Fri 2018-03-09: 06., 07., 08.03. are the last candles of the old contract
  const ROLL = { GC: { bars: BARS, rolls: [['2014-01-01', null, 'GCG14', 1], ['2018-03-09', 'GCG14', 'GCJ18', 1]] } };
  const place = async (ev, order) => { ev.push(await placeOrder(ev, await replay(ev), { order: { market: 'GC', side: 'buy', type: 'stop', qty: 1, price: 99999, ...order }, now: FREE })); };
  it('ohne Angabe: steht nach 9 Kerzen noch, nach der 10. abgelaufen', async () => {
    let ev = await session();
    await place(ev, { id: 'o1' });
    ev = await sync(ev, { markets: MK, now: at('2027-03-11T23:00:00+01:00') });
    assert.ok((await replay(ev)).orders.o1, 'nach 9 Kerzen noch da');
    ev = await sync(ev, { markets: MK, now: at('2027-03-12T23:00:00+01:00') });
    assert.deepEqual(ev.find(e => e.type === 'order.cancel').data, { id: 'o1', reason: 'abgelaufen' });
  });
  it('am letzten Tag des Kontrakts enden alle Orders, auch mit Resttagen und „bis Kontraktende“', async () => {
    let ev = await session();
    await place(ev, { id: 'a', validity: { days: 20 } });
    await place(ev, { id: 'b', validity: { days: null } });
    ev = await sync(ev, { markets: ROLL, now: at('2027-03-02T23:00:00+01:00') });
    assert.deepEqual(Object.keys((await replay(ev)).orders).sort(), ['a', 'b'], 'vor dem letzten Tag noch da');
    ev = await sync(ev, { markets: ROLL, now: at('2027-03-03T23:00:00+01:00') });
    const c = ev.filter(e => e.type === 'order.autocancel');
    assert.deepEqual(c.map(e => e.data), [{ id: 'a', reason: 'Kontraktende' }, { id: 'b', reason: 'Kontraktende' }]);
    assert.equal(BARS[ev.filter(e => e.type === 'day.settle').at(-1).data.i].d, '2018-03-08');
    assert.deepEqual((await replay(ev)).orders, {});
  });
  it('geparkte Orders enden ebenfalls mit dem Kontrakt', async () => {
    let ev = await session();
    await place(ev, { id: 'p' });
    ev.push(await append(ev, { session: 's', ts: FREE.toISOString(), type: 'order.stash', data: { id: 'p' } }));
    ev = await sync(ev, { markets: ROLL, now: at('2027-03-03T23:00:00+01:00') });
    assert.deepEqual((await replay(ev)).stash, {});
  });
  it('Resttage bis Kontraktende und Wechsel zwischen zwei Kerzen', () => {
    const r = ROLL.GC.rolls, i = idx('2018-03-05');
    assert.equal(candlesToContractEnd(BARS, r, i), 3);
    // on the last day of the old contract a new order belongs to the next one (no later roll: up to the end of data)
    const after = BARS.slice(idx('2018-03-09')).filter(b => !(b.d.slice(5) >= '12-24' || b.d.slice(5) <= '01-01')).length;
    assert.equal(candlesToContractEnd(BARS, r, idx('2018-03-08')), after);
    assert.equal(rollBetween(BARS, r, idx('2018-03-08'), idx('2018-03-09')), true);
    assert.equal(rollBetween(BARS, r, idx('2018-03-07'), idx('2018-03-08')), false);
  });
});
