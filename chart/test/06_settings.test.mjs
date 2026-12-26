// 6. Settings: defaults live in localStorage, are read at start and changed in the settings panel. Without
// storage, with broken content or when access throws, the built-in defaults apply; saving never throws.
// The legacy chart has no settings; its tests are skipped. A reference model checks itself.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { getImpl, skipUnless } from './lib.mjs';

const impl = await getImpl();

export const DEFAULTS = {
  market: 'GC', tol: 5, dev: '0.5-2', lengths: ['q'], sides: ['u', 'l'], ratio: 0.15, cot: 26,
  randomView: [320, 80], signalView: [60, 20], near: 0.5, retention: 3, prefetch: true,
};

function mockStorage(init = {}, { failGet = false, failSet = false } = {}) {
  const data = { ...init };
  return {
    data,
    getItem: k => { if (failGet) throw new Error('SecurityError'); return k in data ? data[k] : null; },
    setItem: (k, v) => { if (failSet) throw new Error('QuotaExceeded'); data[k] = String(v); },
    removeItem: k => { delete data[k]; },
  };
}

// reference model: one JSON entry, unknown keys dropped, wrong types fall back per key
const KEY = 'swaplines.settings';
function refLoad(storage, defaults) {
  let saved = {};
  try { saved = JSON.parse(storage?.getItem(KEY) ?? '{}') ?? {}; } catch { saved = {}; }
  const out = {};
  for (const [k, v] of Object.entries(defaults)) out[k] = saved[k] !== undefined && typeof saved[k] === typeof v && Array.isArray(saved[k]) === Array.isArray(v) ? saved[k] : v;
  return out;
}
function refSave(storage, settings) { try { storage?.setItem(KEY, JSON.stringify(settings)); return true; } catch { return false; } }

const cases = (load, save) => [
  ['ohne Speicher → Standardwerte', () => assert.deepEqual(load(null, DEFAULTS), DEFAULTS)],
  ['leerer Speicher → Standardwerte', () => assert.deepEqual(load(mockStorage(), DEFAULTS), DEFAULTS)],
  ['kaputter Inhalt → Standardwerte', () => assert.deepEqual(load(mockStorage({ [KEY]: '{kaputt' }), DEFAULTS), DEFAULTS)],
  ['Zugriff wirft Fehler → Standardwerte', () => assert.deepEqual(load(mockStorage({}, { failGet: true }), DEFAULTS), DEFAULTS)],
  ['Speichern und Laden', () => {
    const s = mockStorage(), mine = { ...DEFAULTS, market: 'NG', tol: 2, lengths: ['q', 's'], signalView: [40, 10] };
    save(s, mine);
    assert.deepEqual(load(s, DEFAULTS), mine);
  }],
  ['teilweise gespeichert → Rest aus Standardwerten, unbekannte Schlüssel fallen weg', () => {
    const s = mockStorage({ [KEY]: JSON.stringify({ tol: 10, foo: 1 }) });
    assert.deepEqual(load(s, DEFAULTS), { ...DEFAULTS, tol: 10 });
  }],
  ['falscher Typ → Standardwert für diesen Schlüssel', () => {
    const s = mockStorage({ [KEY]: JSON.stringify({ tol: 'fünf', lengths: 'q' }) });
    assert.deepEqual(load(s, DEFAULTS), DEFAULTS);
  }],
  ['Speichern wirft nie, auch wenn der Speicher voll ist', () => assert.doesNotThrow(() => save(mockStorage({}, { failSet: true }), DEFAULTS))],
];

describe('Einstellungen: Referenzmodell', () => {
  for (const [title, fn] of cases(refLoad, refSave)) it(title, fn);
});

describe(`Einstellungen (${impl.name})`, () => {
  const need = skipUnless(impl, 'loadSettings', 'saveSettings');
  for (const [title, fn] of cases((s, d) => impl.loadSettings(s, d), (s, v) => impl.saveSettings(s, v))) it(title, { skip: need }, fn);
});
