// Storage adapters with one interface { get(key), set(key, value), list(prefix), delete(key) } (values are JSON), plus event
// chunks per month and the anchor history (last hash of each append, kept apart from the log).
export function memoryStore() {
  const m = new Map();
  return {
    async get(k) { return m.has(k) ? structuredClone(m.get(k)) : null; },
    async set(k, v) { m.set(k, structuredClone(v)); },
    async list(prefix) { return [...m.keys()].filter(k => k.startsWith(prefix)); },
    async delete(k) { m.delete(k); },
  };
}

// localStorage: keys get the prefix "uat:"; reading never throws, writing reports a clear error
export function localStore(ls, ns = 'uat:') {
  return {
    async get(k) { try { const t = ls?.getItem(ns + k); return t == null ? null : JSON.parse(t); } catch { return null; } },
    async set(k, v) {
      if (!ls) throw new Error('Browser-Speicher nicht verfügbar');
      try { ls.setItem(ns + k, JSON.stringify(v)); } catch (e) { throw new Error(`Speicher voll oder gesperrt: ${e.message}`); }
    },
    async list(prefix) {
      const out = [];
      try { for (let i = 0; i < (ls?.length ?? 0); i++) { const k = ls.key(i); if (k?.startsWith(ns + prefix)) out.push(k.slice(ns.length)); } } catch { /* empty */ }
      return out;
    },
    async delete(k) {
      if (!ls) throw new Error('Browser-Speicher nicht verfügbar');
      try { ls.removeItem(ns + k); } catch (e) { throw new Error(`Löschen nicht möglich: ${e.message}`); }
    },
  };
}

// server storage of the artifact (wired up in phase 5); until then any { get, set, list } backend can be passed in
export function serverStore(backend) {
  const need = () => { if (!backend) throw new Error('Server-Speicher nicht angebunden'); return backend; };
  return {
    async get(k) { return need().get(k); },
    async set(k, v) { return need().set(k, v); },
    async list(prefix) { return need().list(prefix); },
    async delete(k) { return need().delete(k); },
  };
}

export const chunkKey = (session, ts) => `uat/${session}/${ts.slice(0, 7)}`;

// write events into their month chunks; events already stored (same seq) are replaced, not duplicated
export async function saveEvents(store, events) {
  const byKey = new Map();
  for (const e of events) { const k = chunkKey(e.session, e.ts); if (!byKey.has(k)) byKey.set(k, []); byKey.get(k).push(e); }
  for (const [k, evs] of byKey) {
    const have = new Map(((await store.get(k)) ?? []).map(e => [e.seq, e]));
    evs.forEach(e => have.set(e.seq, e));
    await store.set(k, [...have.values()].sort((a, b) => a.seq - b.seq));
  }
}
export async function loadEvents(store, session) {
  const keys = (await store.list(`uat/${session}/`)).sort();
  const all = [];
  for (const k of keys) all.push(...((await store.get(k)) ?? []));
  return all.sort((a, b) => a.seq - b.seq);
}

export const anchorKey = session => `anchor/${session}`;
export async function setAnchor(store, session, hash) {
  const list = (await store.get(anchorKey(session))) ?? [];
  if (list.at(-1) !== hash) list.push(hash);
  await store.set(anchorKey(session), list);
}
export async function anchors(store, session) { return (await store.get(anchorKey(session))) ?? []; }
