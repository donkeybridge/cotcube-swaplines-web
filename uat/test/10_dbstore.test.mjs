// 10. Server storage: the { get, set, list } interface on top of the artifact's db capability (one document per key
// in the collection "kv", the key encoded into the document id, the value wrapped as { v }).
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { dbStore, keyToId, idToKey } from '../core/dbstore.mjs';
import { saveEvents, loadEvents, setAnchor, anchors } from '../core/store.mjs';
import { sampleLog } from './helpers.mjs';

// minimal stand-in for the db namespace: collection(path).doc(id).get/set, collection(path).get()
function fakeDb() {
  const docs = new Map(), writes = [];
  const snap = (id, v) => ({ id, exists: v !== undefined, data: () => (v === undefined ? undefined : Object.freeze(structuredClone(v))), metadata: { fromCache: false, hasPendingWrites: false } });
  return {
    writes, docs,
    collection(path) {
      return {
        path,
        doc(id) {
          if (!/^[A-Za-z0-9_\-.~:@+]+$/.test(id) || id === '.' || id === '..') throw new TypeError(`bad segment ${id}`);
          const full = `${path}/${id}`;
          return {
            id, path: full,
            async get() { return snap(id, docs.get(full)); },
            async set(data) {
              if (typeof data !== 'object' || Array.isArray(data)) throw { code: 'invalid_argument' };
  writes.push(full); docs.set(full, structuredClone(data));
},
async delete() { writes.push(`-${full}`); docs.delete(full); },
          };
        },
        async get() {
          const list = [...docs.keys()].filter(k => k.startsWith(path + '/')).sort().map(k => snap(k.slice(path.length + 1), docs.get(k)));
          return { docs: list, size: list.length, empty: !list.length, metadata: { fromCache: false } };
        },
      };
    },
  };
}

describe('Schlüssel ↔ Dokument-ID', () => {
  it('Schrägstriche und andere Zeichen werden umkehrbar kodiert, nur erlaubte Zeichen bleiben', () => {
    for (const k of ['sessions', 'uat/s1/2027-03', 'anchor/s1', 'a b/ä~c']) {
      const id = keyToId(k);
      assert.match(id, /^[A-Za-z0-9_\-.~:@+]+$/);
      assert.equal(idToKey(id), k);
    }
  });
});

describe('dbStore', () => {
  it('get/set/list mit beliebigen JSON-Werten (auch Arrays)', async () => {
    const s = dbStore(fakeDb());
    assert.equal(await s.get('sessions'), null);
    await s.set('sessions', [{ id: 'a' }]);
    await s.set('uat/a/2027-03', [{ seq: 0 }]);
    await s.set('uat/ab/2027-03', [{ seq: 0 }]);
    assert.deepEqual(await s.get('sessions'), [{ id: 'a' }]);
    assert.deepEqual((await s.list('uat/a/')).sort(), ['uat/a/2027-03']);
  });
  it('gelesene Werte sind veränderbare Kopien', async () => {
    const s = dbStore(fakeDb());
    await s.set('k', { x: [1] });
    const v = await s.get('k'); v.x.push(2);
    assert.deepEqual(await s.get('k'), { x: [1] });
  });
  it('Ereignisse und Anker laufen über den Server-Speicher', async () => {
    const db = fakeDb(), s = dbStore(db), ev = await sampleLog('s1');
    await saveEvents(s, ev);
    await setAnchor(s, 's1', ev.at(-1).hash);
    assert.deepEqual((await loadEvents(s, 's1')).map(e => e.hash), ev.map(e => e.hash));
    assert.deepEqual(await anchors(s, 's1'), [ev.at(-1).hash]);
  });
it('delete entfernt das Dokument; danach wird derselbe Wert wieder geschrieben', async () => {
  const db = fakeDb(), s = dbStore(db);
  await s.set('uat/a/2027-03', [1]);
  await s.delete('uat/a/2027-03');
  assert.equal(await s.get('uat/a/2027-03'), null);
  assert.deepEqual(await s.list('uat/'), []);
  await s.set('uat/a/2027-03', [1]);
  assert.deepEqual(await s.get('uat/a/2027-03'), [1]);
});
it('ohne db: klarer Fehler', async () => {
    const s = dbStore(null);
    await assert.rejects(s.get('k'), /Server-Speicher/);
  });
  it('unveränderter Wert wird nicht erneut geschrieben', async () => {
    const db = fakeDb(), s = dbStore(db);
    await s.set('k', [1, 2]);
    await s.set('k', [1, 2]);
    assert.equal(db.writes.length, 1);
  });
});
