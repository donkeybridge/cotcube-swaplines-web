// 5. Cache: fixed upper limit of market datasets in memory, least recently used goes first, an evicted
// dataset is loaded again on demand, a hit does not load, parallel requests for one key load once.
// The legacy chart has no cache (keeps everything); its tests are skipped. A small reference model
// documents the expected behaviour and checks itself.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { getImpl, skipUnless, rng } from './lib.mjs';

const impl = await getImpl();

// reference LRU model
function refCache(limit) {
  const map = new Map(), log = [];
  return {
    get(key) {
      if (map.has(key)) { const v = map.get(key); map.delete(key); map.set(key, v); return v; }
      log.push(key);
      map.set(key, `data:${key}`);
      while (map.size > limit) map.delete(map.keys().next().value);
      return map.get(key);
    },
    keys: () => [...map.keys()], loads: () => log.slice(),
  };
}
const sequence = (seed, n, keys) => { const r = rng(seed); return Array.from({ length: n }, () => keys[Math.floor(r() * keys.length)]); };

describe('Cache: Referenzmodell', () => {
  it('Obergrenze, Verdrängung des am längsten unbenutzten, Neuladen nach Verdrängung', () => {
    const c = refCache(2);
    c.get('GC'); c.get('NG'); c.get('GC'); c.get('ES');
    assert.deepEqual(c.keys(), ['GC', 'ES'], 'NG war am längsten unbenutzt');
    c.get('NG');
    assert.deepEqual(c.loads(), ['GC', 'NG', 'ES', 'NG']);
  });
});

describe(`Cache (${impl.name})`, () => {
  const need = skipUnless(impl, 'createCache');
  const make = limit => {
    const loads = [];
    const cache = impl.createCache({ limit, load: async key => { loads.push(key); await new Promise(r => setTimeout(r, 1)); return `data:${key}`; } });
    return { cache, loads };
  };

  it('Treffer lädt nicht neu, Wert stimmt', { skip: need }, async () => {
    const { cache, loads } = make(3);
    assert.equal(await cache.get('GC'), 'data:GC');
    assert.equal(await cache.get('GC'), 'data:GC');
    assert.deepEqual(loads, ['GC']);
  });
  it('Obergrenze wird nie überschritten', { skip: need }, async () => {
    const { cache } = make(2);
    for (const k of sequence(3, 60, ['GC', 'NG', 'ES', 'M6', 'ZC'])) { await cache.get(k); assert.ok(cache.size <= 2, `size ${cache.size}`); }
  });
  it('Verdrängung und Neuladen wie im Referenzmodell (300 Zufallszugriffe)', { skip: need }, async () => {
    for (const limit of [1, 2, 4]) {
      const { cache, loads } = make(limit), ref = refCache(limit);
      for (const k of sequence(limit * 17, 300, ['GC', 'NG', 'ES', 'M6', 'ZC', 'CL'])) { await cache.get(k); ref.get(k); }
      assert.deepEqual(loads, ref.loads(), `limit ${limit}`);
    }
  });
  it('gleichzeitige Anfragen für denselben Markt laden nur einmal', { skip: need }, async () => {
    const { cache, loads } = make(2);
    const [a, b] = await Promise.all([cache.get('ES'), cache.get('ES')]);
    assert.equal(a, b);
    assert.deepEqual(loads, ['ES']);
  });
  it('fehlgeschlagenes Laden bleibt nicht im Cache', { skip: need }, async () => {
    let fail = true;
    const cache = impl.createCache({ limit: 2, load: async key => { if (fail) throw new Error('offline'); return key; } });
    await assert.rejects(cache.get('GC'));
    fail = false;
    assert.equal(await cache.get('GC'), 'GC');
  });
});
