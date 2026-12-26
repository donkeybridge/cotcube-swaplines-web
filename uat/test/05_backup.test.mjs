// 5. Backup and server anchor: export/import round trip; a broken chain, a foreign or tampered backup is refused;
// an older backup is accepted only when its last hash was an anchor before (with a notice).
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { exportBackup, importBackup, FORMAT } from '../core/backup.mjs';
import { memoryStore, setAnchor, anchors } from '../core/store.mjs';
import { sampleLog } from './helpers.mjs';

async function anchored(ev) {
  const store = memoryStore();
  for (const e of ev) await setAnchor(store, e.session, e.hash);
  return store;
}

describe('Sicherung', () => {
  it('Format-Kennung und kompakter Text', async () => {
    const text = await exportBackup(await sampleLog());
    assert.match(text, new RegExp(`^SWB${FORMAT}:`));
    assert.ok(text.length < JSON.stringify(await sampleLog()).length, 'komprimiert kleiner als das JSON');
  });
  it('Export → Import ergibt dieselben Ereignisse', async () => {
    const ev = await sampleLog(), store = await anchored(ev);
    const r = await importBackup(await exportBackup(ev), store);
    assert.deepEqual(r.events, ev);
    assert.equal(r.notice, null);
  });
  it('bearbeitete Sicherung wird abgelehnt', async () => {
    const ev = await sampleLog(), store = await anchored(ev);
    const bad = structuredClone(ev); bad[4].data.price = 1600;
    await assert.rejects(importBackup(await exportBackup(bad), store), /Kette/);
  });
  it('Sicherung, deren letzter Hash nie Anker war, wird abgelehnt', async () => {
    const ev = await sampleLog(), store = memoryStore();
    await setAnchor(store, 's1', 'a'.repeat(64));
    await assert.rejects(importBackup(await exportBackup(ev), store), /Anker/);
  });
  it('ältere Sicherung mit früherem Anker wird angenommen, mit Hinweis', async () => {
    const ev = await sampleLog(), store = await anchored(ev);
    const r = await importBackup(await exportBackup(ev.slice(0, 12)), store);
    assert.equal(r.events.length, 12);
    assert.match(r.notice, /älter/);
  });
  it('ohne Anker-Speicher (leer) wird die Sicherung abgelehnt', async () => {
    await assert.rejects(importBackup(await exportBackup(await sampleLog()), memoryStore()), /Anker/);
  });
  it('fremdes oder kaputtes Format wird abgelehnt', async () => {
    const store = await anchored(await sampleLog());
    await assert.rejects(importBackup('hallo', store), /Format/);
    await assert.rejects(importBackup('SWB99:abc', store), /Format/);
    await assert.rejects(importBackup(`SWB${FORMAT}:!!kein-base64`, store), /Format/);
  });
  it('Anker-Historie wächst mit, letzter Anker = letzter Hash', async () => {
    const ev = await sampleLog(), store = await anchored(ev);
    const list = await anchors(store, 's1');
    assert.equal(list.length, ev.length);
    assert.equal(list.at(-1), ev.at(-1).hash);
  });
});
