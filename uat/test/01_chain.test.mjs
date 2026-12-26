// 1. Event log: canonical serialization, hash chain, tamper detection.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { canonical, sha256Hex } from '../core/canon.mjs';
import { append, verifyChain, hashOf, SCHEMA } from '../core/log.mjs';
import { sampleLog } from './helpers.mjs';

describe('Kanonische Serialisierung', () => {
  it('Schlüssel sortiert, auch verschachtelt; Arrays in ihrer Reihenfolge', () => {
    assert.equal(canonical({ b: 1, a: { d: [3, 1], c: null } }), '{"a":{"c":null,"d":[3,1]},"b":1}');
    assert.equal(canonical({ a: 1, b: 2 }), canonical({ b: 2, a: 1 }));
  });
  it('undefined-Felder fallen weg, Zahlen und Texte wie JSON', () => {
    assert.equal(canonical({ a: undefined, b: 'ü', c: 1.5 }), '{"b":"ü","c":1.5}');
  });
  it('SHA-256 als Hex (Testvektor "abc")', async () => {
    assert.equal(await sha256Hex('abc'), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  });
});

describe('Hash-Kette', () => {
  it('Ereignisse tragen Version, fortlaufende seq, prev = Hash des Vorgängers', async () => {
    const ev = await sampleLog();
    ev.forEach((e, k) => {
      assert.equal(e.v, SCHEMA); assert.equal(e.seq, k);
      assert.equal(e.prev, k ? ev[k - 1].hash : null);
    });
  });
  it('hash = SHA-256(prev + kanonisches Ereignis ohne hash)', async () => {
    const [e0, e1] = await sampleLog();
    const { hash, ...rest } = e1;
    assert.equal(hash, await sha256Hex((e0.hash) + canonical(rest)));
    assert.equal(await hashOf(e1), e1.hash);
  });
  it('unveränderte Kette ist gültig', async () => {
    assert.deepEqual(await verifyChain(await sampleLog()), { ok: true, length: 20 });
  });
  it('leere Kette ist gültig', async () => {
    assert.deepEqual(await verifyChain([]), { ok: true, length: 0 });
  });

  const tamper = {
    'Feld geändert': ev => { ev[5].data.price = 1690; },
    'Ereignis entfernt': ev => { ev.splice(7, 1); },
    'Ereignisse vertauscht': ev => { [ev[8], ev[9]] = [ev[9], ev[8]]; },
    'Ereignis eingefügt': ev => { ev.splice(4, 0, { ...ev[4] }); },
    'Hash ersetzt (passend neu berechnet nur für dieses Ereignis)': ev => { ev[3].hash = 'f'.repeat(64); },
    'Zeitstempel geändert': ev => { ev[12].ts = '2027-01-01T00:00:00.000Z'; },
    'Sitzung geändert': ev => { ev[2].session = 'x'; },
  };
  for (const [name, fn] of Object.entries(tamper)) it(`Manipulation wird erkannt: ${name}`, async () => {
    const ev = structuredClone(await sampleLog());
    fn(ev);
    const r = await verifyChain(ev);
    assert.equal(r.ok, false);
    assert.ok(Number.isInteger(r.at) && r.at >= 0, `Fehlerstelle ${r.at}`);
    assert.ok(typeof r.reason === 'string' && r.reason.length);
  });
  it('Fehlerstelle zeigt auf das erste kaputte Ereignis', async () => {
    const ev = structuredClone(await sampleLog());
    ev[10].data.qty = 9;
    assert.equal((await verifyChain(ev)).at, 10);
  });
  it('append verlangt eine gültige Vorgänger-Kette nicht neu zu berechnen, prüft aber die Sitzung', async () => {
    const ev = await sampleLog('s1');
    await assert.rejects(append(ev, { session: 's2', ts: new Date().toISOString(), type: 'order.cancel', data: { id: 'o1' } }));
  });
  it('unbekannter Ereignistyp wird abgelehnt', async () => {
    await assert.rejects(append([], { session: 's', ts: new Date().toISOString(), type: 'foo', data: {} }));
  });
});
