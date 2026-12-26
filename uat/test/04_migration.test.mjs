// 4. Versioning: stored events are never rewritten; upcasters lift old versions in memory, the chain stays valid,
// every old fixture log loads, verifies and recomputes to the recorded account. After migration a checkpoint in
// the current version is appended.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { upcast, upcastAll, CURRENT } from '../core/migrate.mjs';
import { verifyChain } from '../core/log.mjs';
import { replay, equity, migrateWithCheckpoint } from '../core/state.mjs';

const dir = join(dirname(fileURLToPath(import.meta.url)), 'fixtures');
const fixtures = readdirSync(dir).filter(f => /^log_v\d+\.json$/.test(f)).map(f => [f, JSON.parse(readFileSync(join(dir, f), 'utf8'))]);

describe('Migration', () => {
  it('es gibt mindestens ein Beispielprotokoll pro älterer Version', () => {
    for (let v = 1; v < CURRENT; v++) assert.ok(fixtures.some(([f]) => f === `log_v${v}.json`), `log_v${v}.json fehlt`);
  });
  for (const [name, fx] of fixtures) {
    it(`${name}: gespeicherte Kette ist unverändert gültig`, async () => {
      assert.equal((await verifyChain(fx.events)).ok, true);
    });
    it(`${name}: Hochstufen ändert die gespeicherten Ereignisse nicht`, () => {
      const before = structuredClone(fx.events);
      upcastAll(fx.events);
      assert.deepEqual(fx.events, before);
    });
    it(`${name}: nach dem Hochstufen haben alle Ereignisse die aktuelle Version und ihre Felder`, () => {
      const up = upcastAll(fx.events);
      up.forEach(e => assert.equal(e.v, CURRENT));
      const start = up.find(e => e.type === 'session.start');
      assert.equal(typeof start.data.startCapital, 'number');
      up.filter(e => e.type === 'fill').forEach(e => assert.equal(typeof e.data.fee, 'number'));
    });
    it(`${name}: nachgerechnet = festgehaltener Kontostand`, async () => {
      const s = await replay(fx.events);
      assert.ok(Math.abs(s.cash - fx.expect.cash) < 1e-6, `cash ${s.cash}`);
      assert.ok(Math.abs(equity(s) - fx.expect.equity) < 1e-6, `equity ${equity(s)}`);
    });
    it(`${name}: Migration hängt einen Kontrollpunkt in aktueller Version an, Kette bleibt gültig`, async () => {
      const { events, checkpoint } = await migrateWithCheckpoint(fx.events, '2030-01-01T00:00:00.000Z');
      assert.equal(checkpoint.v, CURRENT);
      assert.equal(checkpoint.type, 'checkpoint');
      assert.equal(events.at(-1), checkpoint);
      assert.equal((await verifyChain(events)).ok, true);
      const a = await replay(events), b = await replay(fx.events, { useCheckpoints: false });
      assert.ok(Math.abs(a.cash - b.cash) < 1e-9);
      assert.equal(a.replayed, 0, 'nach dem neuen Kontrollpunkt ist nichts mehr nachzuspielen');
    });
  }
  it('unbekannte (zukünftige) Version wird abgelehnt statt geraten', () => {
    assert.throws(() => upcast({ v: CURRENT + 1, type: 'fill', data: {} }), /Version/);
  });
});
