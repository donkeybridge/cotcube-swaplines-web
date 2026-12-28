// 3. Monthly checkpoints and monthly storage chunks.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { replay, checkpointDue, checkpointEvent, equity } from '../core/state.mjs';
import { append, verifyChain } from '../core/log.mjs';
import { memoryStore, chunkKey, saveEvents, loadEvents } from '../core/store.mjs';
import { sampleLog } from './helpers.mjs';

// a long session over ~3 months: one settlement per day, a trade now and then, checkpoints when due
async function longLog() {
  const ev = [];
  const t = d => new Date(Date.parse('2027-01-04T21:00:00Z') + d * 86400000).toISOString();
  const add = async (d, type, data) => ev.push(await append(ev, { session: 'L', ts: t(d), type, data }));
  await add(0, 'session.start', { startCapital: 20000, ruleset: 1, data: 'x', legs: [{ market: 'CL', asOf: { i: 100, d: '2011-03-01' }, multiplier: 1000, tick: 0.01, marginPct: 8 }] });
  for (let d = 1; d <= 90; d++) {
    if (checkpointDue(ev, t(d))) ev.push(await checkpointEvent(ev, t(d)));
    const px = 80 + Math.sin(d / 5) * 3;
    if (d % 10 === 1) {
      await add(d, 'order.place', { market: 'CL', id: `o${d}`, side: d % 20 === 1 ? 'buy' : 'sell', type: 'market', qty: 0.5, price: null, validity: { until: null } });
      await add(d, 'fill', { market: 'CL', orderId: `o${d}`, side: d % 20 === 1 ? 'buy' : 'sell', qty: 0.5, price: px, fee: 1 });
    }
    await add(d, 'day.settle', { market: 'CL', i: 100 + d, bar: { o: px, h: px + 0.5, l: px - 0.5, c: px, f: 1.05 } });
  }
  return ev;
}

describe('Kontrollpunkte', () => {
  it('pro Monat genau ein Kontrollpunkt, als Ereignis in der Kette', async () => {
    const ev = await longLog();
    const cps = ev.filter(e => e.type === 'checkpoint');
    assert.equal(cps.length, 3, 'Februar, März, April');
    assert.deepEqual(cps.map(e => e.ts.slice(0, 7)), ['2027-02', '2027-03', '2027-04']);
    assert.equal((await verifyChain(ev)).ok, true);
  });
  it('Zustand ab letztem Kontrollpunkt = Zustand aus der ganzen Kette', async () => {
    const ev = await longLog();
    const full = await replay(ev, { useCheckpoints: false }), fast = await replay(ev);
    assert.deepEqual(fast.legs.CL.position, full.legs.CL.position);
    assert.ok(Math.abs(fast.cash - full.cash) < 1e-9);
    assert.ok(Math.abs(equity(fast) - equity(full)) < 1e-9);
    assert.equal(fast.legs.CL.day, full.legs.CL.day);
    assert.ok(fast.replayed < full.replayed, `nur Rest nachgespielt (${fast.replayed} statt ${full.replayed})`);
  });
});

describe('Ablage in Monatsstücken', () => {
  it('Schlüssel uat/<Sitzung>/<JJJJ-MM>', () => {
    assert.equal(chunkKey('s1', '2027-03-05T10:00:00.000Z'), 'uat/s1/2027-03');
  });
  it('Speichern und Laden über Monatsgrenzen gibt die Kette unverändert zurück', async () => {
    const ev = await longLog(), store = memoryStore();
    await saveEvents(store, ev);
    assert.deepEqual((await store.list('uat/L/')).sort(), ['uat/L/2027-01', 'uat/L/2027-02', 'uat/L/2027-03', 'uat/L/2027-04']);
    assert.deepEqual(await loadEvents(store, 'L'), ev);
  });
  it('erneutes Speichern ist idempotent (keine doppelten Ereignisse)', async () => {
    const ev = await sampleLog(), store = memoryStore();
    await saveEvents(store, ev); await saveEvents(store, ev);
    assert.deepEqual(await loadEvents(store, 's1'), ev);
  });
});
