// 6. Storage adapters: same interface { get, set, list }; localStorage wrapped in try/catch; server placeholder.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { memoryStore, localStore, serverStore } from '../core/store.mjs';

function fakeLocalStorage({ failGet = false, failSet = false } = {}) {
  const data = new Map();
  return {
    get length() { return data.size; },
    key: i => [...data.keys()][i] ?? null,
    getItem: k => { if (failGet) throw new Error('SecurityError'); return data.has(k) ? data.get(k) : null; },
    setItem: (k, v) => { if (failSet) throw new Error('QuotaExceededError'); data.set(k, String(v)); },
    removeItem: k => data.delete(k),
  };
}

for (const [name, make] of [['Speicher im Arbeitsspeicher', () => memoryStore()], ['localStorage', () => localStore(fakeLocalStorage())]]) {
  describe(`Adapter: ${name}`, () => {
    it('set/get mit JSON-Werten', async () => {
      const s = make();
      await s.set('uat/a/2027-01', [{ x: 1 }]);
      assert.deepEqual(await s.get('uat/a/2027-01'), [{ x: 1 }]);
      assert.equal(await s.get('fehlt'), null);
    });
    it('list nach Präfix', async () => {
      const s = make();
      await s.set('uat/a/1', 1); await s.set('uat/a/2', 2); await s.set('uat/b/1', 3);
      assert.deepEqual((await s.list('uat/a/')).sort(), ['uat/a/1', 'uat/a/2']);
    });
    it('delete entfernt einen Schlüssel, andere bleiben; fehlender Schlüssel ist kein Fehler', async () => {
      const s = make();
      await s.set('uat/a/1', 1); await s.set('uat/a/2', 2);
      await s.delete('uat/a/1');
      assert.equal(await s.get('uat/a/1'), null);
      assert.deepEqual(await s.list('uat/a/'), ['uat/a/2']);
      await s.delete('fehlt');
    });
  });
}

describe('localStorage: Fehlerfälle', () => {
  it('Lesen gesperrt → null statt Absturz', async () => {
    assert.equal(await localStore(fakeLocalStorage({ failGet: true })).get('x'), null);
  });
  it('Schreiben voll → Fehler mit Hinweis, nicht still verschluckt', async () => {
    await assert.rejects(localStore(fakeLocalStorage({ failSet: true })).set('x', 1), /Speicher/);
  });
  it('kein localStorage vorhanden → Fehler beim Schreiben, null beim Lesen', async () => {
    const s = localStore(null);
    assert.equal(await s.get('x'), null);
    await assert.rejects(s.set('x', 1), /Speicher/);
  });
  it('kaputter Inhalt → null', async () => {
    const ls = fakeLocalStorage(); ls.setItem('uat:x', '{kaputt');
    assert.equal(await localStore(ls).get('x'), null);
  });
});

describe('Server-Speicher (Platzhalter bis Phase 5)', () => {
  it('ohne Anbindung: klarer Fehler', async () => {
    await assert.rejects(serverStore(null).get('x'), /Server-Speicher/);
  });
  it('mit Anbindung (get/set/list): leitet weiter', async () => {
    const backend = memoryStore();
    const s = serverStore(backend);
    await s.set('k', { a: 1 });
    assert.deepEqual(await s.get('k'), { a: 1 });
  assert.deepEqual(await s.list('k'), ['k']);
  await s.delete('k');
  assert.equal(await s.get('k'), null);
});
});
