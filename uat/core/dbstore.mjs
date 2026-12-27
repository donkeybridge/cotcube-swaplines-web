// Server storage on the artifact's db capability, with the { get, set, list, delete } interface of store.mjs: one document
// per key in the collection "kv", the key encoded into the document id, the value wrapped as { v } (db documents
// must be objects). Unchanged values are not written again (one write per real change).
const COLL = 'kv';

// letters, digits and "_-.:@" stay; "/" becomes "~"; anything else becomes "+" and four hex digits (UTF-16 unit)
export const keyToId = k => k.replace(/[^A-Za-z0-9_\-.:@]/g, c => c === '/' ? '~' : '+' + c.charCodeAt(0).toString(16).padStart(4, '0'));
export const idToKey = id => id.replace(/\+([0-9a-f]{4})|~/g, (m, hex) => hex ? String.fromCharCode(parseInt(hex, 16)) : '/');

export function dbStore(db) {
  const need = () => { if (!db) throw new Error('Server-Speicher nicht verfügbar'); return db.collection(COLL); };
  const last = new Map(); // key -> JSON last read or written, to skip unchanged writes
  return {
    async get(k) {
      const snap = await need().doc(keyToId(k)).get();
      if (!snap.exists) return null;
      const v = snap.data().v ?? null;
      last.set(k, JSON.stringify(v));
      return v == null ? null : structuredClone(v);
    },
    async set(k, v) {
      const json = JSON.stringify(v);
      if (last.get(k) === json) return;
      await need().doc(keyToId(k)).set({ v: JSON.parse(json) });
      last.set(k, json);
    },
    async list(prefix) {
      const snap = await need().get();
      return snap.docs.map(d => idToKey(d.id)).filter(k => k.startsWith(prefix));
    },
    async delete(k) {
      await need().doc(keyToId(k)).delete();
      last.delete(k);
    },
  };
}
