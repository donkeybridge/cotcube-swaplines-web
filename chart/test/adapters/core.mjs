// Core adapter: maps the planned chart/core.mjs onto the test interface. As long as core.mjs does not exist,
// it exports only `name` and `available = false`, and every test that needs a missing function is skipped.
//
// Planned core API (see chart/test/README.md):
//   decodeFile(text) / decodeTolerance(bytes, tol)   per-tolerance decodable file format
//   decodeRows(rows, { bars, tick })                 compact rows -> line store (typed arrays)
//   snapshot(line, D)                                state of one line at the as-of day
//   linesInView(store, { asOf, N, sel, view, y0, y1, lastBar })   time index + vertical culling
//   signals(set, { bars, tick, ratio }) / pickSignal(byDay, rng)
//   createCache({ limit, load })                     LRU cache of market datasets
//   loadSettings(storage, defaults) / saveSettings(storage, settings)
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const file = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'core.mjs');
const core = existsSync(file) ? await import(file) : {};

export const name = 'core';
export const available = existsSync(file);
export const {
  decodeFile, decodeRows, encodeTolerances, decodeTolerance, snapshot, prepare, visible, linesInView,
  signalDays, pickSignal, priceAt, createCache, loadSettings, saveSettings, factorAt, nominal, contractInfo, aggregateBars, detailLevel, effectiveLengths, groupMarkets, toggleFavorite, stepAsOf, changedLines,
} = core;
