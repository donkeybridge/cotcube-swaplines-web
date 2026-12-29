// 17. Exchangeable rules: break of a line and stop of the automatic exit; parameters, injected rules, no look ahead.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { addRule, rulesFor, ruleSpec, ruleText, applyBreaks, stopFrom, BREAK_DEFAULT, BREAK_OLD } from '../core/rules.mjs';

// resistance at 100 (flat, touches on days 25, 30, 40); every candle has a range of 4; closes set per day from 41 on
const candle = (c, h = c + 2) => ({ o: c, h, l: h - 4, c });
const make = closes => [...Array.from({ length: 41 }, (_, j) => [25, 30, 40].includes(j) ? candle(98, 100) : candle(95)), ...closes.map(c => Array.isArray(c) ? candle(...c) : candle(c))];
const old = (bars, up = true) => { const j = bars.findIndex((b, k) => k > 40 && (up ? b.h > 100.5 : b.l < 99.5)); return j < 0 ? null : j - 40; };
const brk = (closes, spec = BREAK_DEFAULT) => { const bars = make(closes); return applyBreaks({ n: 1, l: [['uf', [25, 5, 10], 0, old(bars)]] }, spec, { bars, tick: 0.1, tol: 5 }).l[0][3]; };

describe('Bruchregel', () => {
  it('Beispiel: Docht bleibt, ein kleiner Schluss bleibt, der zweite bricht', () => assert.equal(brk([[99, 101], 101, 102]), 3));
  it('Schluss zurück unter die Linie: das Zählen beginnt von vorne', () => assert.equal(brk([101, 99, 101, 98, 101, 101]), 6));
  it('Schluss innerhalb der Toleranz zählt nicht', () => assert.equal(brk([100.4, 100.4, 100.4]), null));
  it('Schluss genau auf Linie + Toleranz zählt nicht (Rundung entscheidet nicht)', () => assert.equal(brk([[100.5, 101], [100.5, 101], [100.5, 101]]), null));
  it('Sprung ab ¾ Tagesspanne (3 Punkte) bricht sofort, knapp darunter nicht', () => { assert.equal(brk([103, 90]), 1); assert.equal(brk([102.9, 90]), null); });
  it('Kerzen ganz ohne Spanne: kein Sprung, zwei Schlüsse nötig', () => {
    const flat = c => ({ o: c, h: c, l: c, c }), bars = [...Array.from({ length: 41 }, (_, j) => flat(j === 40 ? 0.3 : 0.1)), flat(0.4), flat(0.4)];
    assert.equal(applyBreaks({ n: 1, l: [['uf', [20, 10, 10], 0, 1]] }, BREAK_DEFAULT, { bars, tick: 0.01, tol: 1 }).l[0][3], 2);
  });
  it('Parameter: Sprung aus, drei Schlüsse, andere Schwelle', () => {
    assert.equal(brk([110, 90], { id: 'schluss', sprung: 0 }), null);
    assert.equal(brk([101, 101, 101], { id: 'schluss', n: 3 }), 3);
    assert.equal(brk([102, 90], { id: 'schluss', sprung: 0.5 }), 1);
  });
  it('alte Regel: unverändert der erste Docht', () => assert.equal(brk([[99, 101], 90], BREAK_OLD), 1));
  it('nie gebrochen bleibt nie gebrochen; Eingabe wird nicht verändert', () => {
    assert.equal(brk([95, 95]), null);
    const bars = make([[99, 101], 101, 102]), set = { n: 1, l: [['uf', [25, 5, 10], 0, 1]] };
    applyBreaks(set, BREAK_DEFAULT, { bars, tick: 0.1, tol: 5 }); assert.equal(set.l[0][3], 1);
  });
  it('Unterstützung spiegelbildlich, logarithmisch, mit Steigung', () => {
    // support rising 0.001 ln units a day from 100 on day 40; tolerance 0.5 %
    const line = j => 100 * Math.exp(0.001 * (j - 40)), flat = Array.from({ length: 41 }, (_, j) => ({ o: line(j) + 1, h: line(j) + 4, l: line(j), c: line(j) + 1 }));
    const day = (j, c) => ({ o: c, h: c + 2, l: c - 2, c });
    const bars = [...flat, day(41, line(41) - 1), day(42, line(42) + 0.5), day(43, line(43) - 1), day(44, line(44) - 1)];
    assert.equal(applyBreaks({ n: 1, l: [['lr', [25, 5, 10], 1000, 1]] }, BREAK_DEFAULT, { bars, tick: 0.1, space: 'log', tol: 0.5 }).l[0][3], 4);
  });
});

describe('Regeln einsetzen', () => {
  it('eigene Bruchregel mit Parameter; sieht nur Vergangenheit', () => {
    const seen = [];
    addRule('break', 't-docht', { label: 'Test', params: { weit: { label: 'weit', value: 2 } }, fn: ({ wick, close }, { weit }) => { seen.push(close(-1)); return wick(0) >= weit; } });
    assert.equal(brk([[99, 101], [99, 102]], { id: 't-docht' }), 2);
    assert.equal(brk([[99, 101], [99, 102]], { id: 't-docht', weit: 1 }), 1);
    assert.ok(seen.length && seen.every(Number.isNaN));
    assert.ok(rulesFor('break').some(r => r.id === 't-docht'));
  });
  it('eigene Stop-Regel; ohne Preis bleibt der Stop, morgen ist unsichtbar', () => {
    addRule('stop', 't-spanne', { label: 'Test', params: { x: { label: 'x', value: 1 } }, fn: ({ bar, side, range }, { x }) => { assert.equal(bar(-1), undefined); return side === 'long' ? bar(0).c - x * range : null; } });
    const bars = make([95, 97]);
    assert.equal(stopFrom({ id: 't-spanne', x: 2 }, bars, 42, 'long'), 89); assert.equal(stopFrom({ id: 't-spanne' }, bars, 42, 'short'), null);
  });
  it('Stab für Stab: Abstand und Innenstäbe als Parameter', () => {
    const b = [{ o: 5, h: 10, l: 2, c: 6 }, { o: 5, h: 8, l: 4, c: 6 }];
    assert.equal(stopFrom({ id: 'stab', ticks: 2 }, b, 1, 'long', 0.5), 1); assert.equal(stopFrom({ id: 'stab', ticks: 0, innen: 1 }, b, 1, 'long', 0.5), 4);
  });
  it('fehlende und falsche Werte: Standard bzw. Untergrenze; Text; Unbekanntes und Doppeltes wird abgelehnt', () => {
    assert.deepEqual(ruleSpec('break', { id: 'schluss', n: 0, sprung: 'x', fremd: 1 }), { id: 'schluss', n: 1, sprung: 0.75 });
    assert.match(ruleText('break', BREAK_DEFAULT), /Schlüsse in Folge 2.*0,75/);
    assert.throws(() => ruleSpec('break', { id: 'gibtsnicht' }), /nicht bekannt/);
    assert.throws(() => addRule('stop', 'stab', { fn: () => 1 }), /gibt es schon/);
  });
});
