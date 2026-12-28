// Writes the old-version fixture logs (run once per released schema version; files are checked in and never
// regenerated afterwards). Expected values are worked out by hand, not by the code under test.
import { writeFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { append } from '../core/log.mjs';
import { checkpointEvent } from '../core/state.mjs';
import { sampleLog } from './helpers.mjs';

const dir = join(dirname(fileURLToPath(import.meta.url)), 'fixtures');
const once = (name, write) => { if (existsSync(join(dir, name))) console.log(name, 'liegt schon vor, bleibt unverändert'); else return write(); };
await once('log_v1.json', async () => {
const ev = [], t = d => new Date(Date.parse('2026-12-28T21:00:00Z') + d * 86400000).toISOString();
const add = async (d, type, data) => ev.push(await append(ev, { session: 'v1demo', ts: t(d), type, data, v: 1 }));
// v1: session.start has `capital`, fills may lack `fee`
await add(0, 'session.start', { capital: 10000, market: 'GC', asOf: { i: 2500, d: '2010-11-15' }, multiplier: 100, tick: 0.1, ruleset: 1, data: 'v1' });
await add(0, 'order.place', { id: 'a', side: 'buy', type: 'market', qty: 1, price: null, validity: { until: 0 } });
await add(1, 'fill', { orderId: 'a', side: 'buy', qty: 1, price: 100 });
await add(1, 'day.settle', { i: 2501, bar: { o: 100, h: 106, l: 99, c: 105, f: 1 } });
await add(2, 'order.place', { id: 'b', side: 'sell', type: 'limit', qty: 1, price: 110, validity: { until: null } });
await add(2, 'fill', { orderId: 'b', side: 'sell', qty: 1, price: 110 });
await add(2, 'day.settle', { i: 2502, bar: { o: 105, h: 111, l: 104, c: 108, f: 1 } });
await add(3, 'order.place', { id: 'c', side: 'buy', type: 'market', qty: 0.5, price: null, validity: { until: 3 } });
await add(3, 'fill', { orderId: 'c', side: 'buy', qty: 0.5, price: 108 });
await add(3, 'day.settle', { i: 2503, bar: { o: 108, h: 109, l: 105, c: 106, f: 1 } });
// cash 10000 + (110-100)*1*100 = 11000; open long 0.5 @108, mark 106 -> -100; equity 10900
writeFileSync(join(dir, 'log_v1.json'), JSON.stringify({ version: 1, expect: { cash: 11000, equity: 10900 }, events: ev }, null, 1) + '\n');
console.log('log_v1.json', ev.length, 'Ereignisse');
});

// v2 (one market per session): the shared sample log, then a checkpoint and one more settlement after it
await once('log_v2.json', async () => {
  const ev = await sampleLog('v2demo');
  ev.push(await checkpointEvent(ev, '2027-02-01T21:30:00.000Z'));
  ev.push(await append(ev, { session: 'v2demo', ts: '2027-02-01T21:30:00.000Z', type: 'day.settle', data: { i: 3012, bar: { o: 1655, h: 1660, l: 1645, c: 1650, f: 1.2 } } }));
  // after sampleLog: cash 49099.75, short 0.55 @1668; mark 1650 -> unrealized (1668-1650)*0.55*100 = 990; equity 50089.75
  writeFileSync(join(dir, 'log_v2.json'), JSON.stringify({ version: 2, expect: { cash: 49099.75, equity: 50089.75 }, events: ev }, null, 1) + '\n');
  console.log('log_v2.json', ev.length, 'Ereignisse');
});
