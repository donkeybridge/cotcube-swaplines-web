// 2. State from the log: orders, stash, fills (open, add, reduce, reverse), cash, equity, pause.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { replay, apply, emptyState, equity } from '../core/state.mjs';
import { append } from '../core/log.mjs';
import { sampleLog, EXPECTED, close, ts, gc } from './helpers.mjs';

describe('Zustand aus dem Protokoll', () => {
  it('Beispielsitzung: Kontostand, Position, Durchschnittspreis, Equity, Tag', async () => {
    const s = await replay(await sampleLog());
    assert.ok(close(s.cash, EXPECTED.cash), `cash ${s.cash}`);
    assert.ok(close(gc(s).position.qty, EXPECTED.qty), `qty ${gc(s).position.qty}`);
    assert.ok(close(gc(s).position.avg, EXPECTED.avg), `avg ${gc(s).position.avg}`);
    assert.ok(close(equity(s), EXPECTED.equity), `equity ${equity(s)}`);
    assert.equal(gc(s).day, EXPECTED.day);
  });
  it('Orders: ausgeführte und gelöschte verschwinden, keine offenen mehr', async () => {
    const s = await replay(await sampleLog());
    assert.deepEqual(Object.keys(s.orders), []);
    assert.deepEqual(Object.keys(s.stash), []);
  });
  it('Stash: geparkte Order ist inaktiv und kommt mit restore zurück (Änderung bleibt erhalten)', async () => {
    const ev = (await sampleLog()).slice(0, 8);
    let s = await replay(ev.slice(0, 7));
    assert.equal(s.orders.o2, undefined);
    assert.equal(s.stash.o2.price, 1680);
    s = await replay((await sampleLog()).slice(0, 11));
    assert.equal(s.orders.o2.price, 1680);
    assert.equal(s.stash.o2, undefined);
  });
  it('Spielleiter-Löschung vor der Pause entfernt die Einstiegs-Order, Pause setzt den Tag weiter', async () => {
    const ev = (await sampleLog()).slice(0, 16);
    const s = await replay(ev);
    assert.equal(s.orders.o2, undefined);
    assert.equal(gc(s).day, 3009);
    assert.deepEqual(s.log.autocancelled, ['o2']);
  });
  it('Teilausführung lässt die Order mit Restmenge stehen', async () => {
    const ev = [];
    const add = async (type, data) => ev.push(await append(ev, { session: 'p', ts: ts(0), type, data }));
    await add('session.start', { startCapital: 1000, ruleset: 1, data: 'x', legs: [{ market: 'ES', asOf: { i: 10, d: '2015-01-02' }, multiplier: 50, tick: 0.25, marginPct: 5 }] });
    await add('order.place', { market: 'ES', id: 'a', side: 'buy', type: 'limit', qty: 1, price: 2000, validity: { until: null } });
    await add('fill', { market: 'ES', orderId: 'a', side: 'buy', qty: 0.4, price: 2000, fee: 0 });
    const s = await replay(ev);
    assert.ok(close(s.orders.a.qty, 0.6));
    assert.ok(close(s.legs.ES.position.qty, 0.4));
  });
  it('Ereignis vor session.start wird abgelehnt', () => {
    assert.throws(() => apply(emptyState(), { v: 2, type: 'fill', data: { orderId: 'x', side: 'buy', qty: 1, price: 1, fee: 0 } }));
  });
  it('Regelwerk-Wechsel wird übernommen', async () => {
    const ev = await sampleLog();
    ev.push(await append(ev, { session: 's1', ts: ts(6), type: 'ruleset.change', data: { from: 1, to: 2 } }));
    assert.equal((await replay(ev)).ruleset, 2);
  });
});
