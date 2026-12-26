// 7. Calendar and clock: real trading days (Mon–Fri, holidays noted and skipped), new candle at 22:30 Berlin,
// order lock 15:30–22:30, historic pause window 24.12.–01.01. skipped in zero time.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { berlin, settledDays, isOrderLocked, inPause, advanceHistoric } from '../core/calendar.mjs';

const at = s => new Date(s); // ISO with offset

describe('Berliner Zeit', () => {
  it('Sommer- und Winterzeit', () => {
    assert.deepEqual(berlin(at('2027-07-01T20:30:00Z')), { ymd: '2027-07-01', hm: '22:30', dow: 4 });
    assert.deepEqual(berlin(at('2027-01-15T21:30:00Z')), { ymd: '2027-01-15', hm: '22:30', dow: 5 });
  });
});

describe('Sperrfenster 15:30–22:30', () => {
  it('Grenzen: 15:29 frei, 15:30 gesperrt, 22:29 gesperrt, 22:30 frei', () => {
    assert.equal(isOrderLocked(at('2027-03-03T15:29:00+01:00')), false);
    assert.equal(isOrderLocked(at('2027-03-03T15:30:00+01:00')), true);
    assert.equal(isOrderLocked(at('2027-03-03T22:29:59+01:00')), true);
    assert.equal(isOrderLocked(at('2027-03-03T22:30:00+01:00')), false);
  });
  it('am Wochenende und an Feiertagen nicht gesperrt', () => {
    assert.equal(isOrderLocked(at('2027-03-06T18:00:00+01:00')), false);
    assert.equal(isOrderLocked(at('2027-05-01T18:00:00+02:00'), { holidays: ['2027-05-01'] }), false);
  });
  it('Fenster einstellbar', () => {
    assert.equal(isOrderLocked(at('2027-03-03T14:00:00+01:00'), { from: '13:00', to: '20:00' }), true);
  });
});

describe('Abgerechnete echte Handelstage (neue Kerze ab 22:30)', () => {
  const start = at('2027-03-01T10:00:00+01:00'); // Montag
  it('vor dem ersten 22:30: 0, danach 1', () => {
    assert.equal(settledDays(start, at('2027-03-01T22:29:00+01:00')), 0);
    assert.equal(settledDays(start, at('2027-03-01T22:30:00+01:00')), 1);
  });
  it('über das Wochenende: Mo–Fr = 5, Sa/So kommen keine dazu', () => {
    assert.equal(settledDays(start, at('2027-03-05T23:00:00+01:00')), 5);
    assert.equal(settledDays(start, at('2027-03-07T23:00:00+01:00')), 5);
    assert.equal(settledDays(start, at('2027-03-08T22:30:00+01:00')), 6);
  });
  it('Feiertag wird übersprungen', () => {
    assert.equal(settledDays(start, at('2027-03-05T23:00:00+01:00'), { holidays: ['2027-03-03'] }), 4);
  });
  it('Start nach 22:30: der Starttag zählt nicht', () => {
    assert.equal(settledDays(at('2027-03-01T23:00:00+01:00'), at('2027-03-02T22:30:00+01:00')), 1);
  });
  it('über die Zeitumstellung (28.03.2027) bleibt es bei einer Kerze pro Tag', () => {
    assert.equal(settledDays(at('2027-03-26T10:00:00+01:00'), at('2027-03-29T22:30:00+02:00')), 2);
  });
});

describe('Historische Pause 24.12.–01.01.', () => {
  it('inPause', () => {
    assert.equal(inPause('2012-12-23'), false);
    assert.equal(inPause('2012-12-24'), true);
    assert.equal(inPause('2013-01-01'), true);
    assert.equal(inPause('2013-01-02'), false);
  });
  const bars = ['2012-12-20', '2012-12-21', '2012-12-24', '2012-12-26', '2012-12-27', '2012-12-28', '2012-12-31', '2013-01-02', '2013-01-03'].map(d => ({ d }));
  it('ein Schritt über die Pause springt in Nullzeit auf den ersten Tag danach und meldet die übersprungenen Tage', () => {
    assert.deepEqual(advanceHistoric(bars, 1, 1), { i: 7, skipped: [2, 3, 4, 5, 6] });
  });
  it('normaler Schritt ohne Pause', () => {
    assert.deepEqual(advanceHistoric(bars, 0, 1), { i: 1, skipped: [] });
    assert.deepEqual(advanceHistoric(bars, 7, 1), { i: 8, skipped: [] });
  });
  it('mehrere Schritte zählen nur Nicht-Pausentage', () => {
    assert.deepEqual(advanceHistoric(bars, 0, 3), { i: 8, skipped: [2, 3, 4, 5, 6] });
  });
  it('am Ende der Daten bleibt es stehen', () => {
    assert.deepEqual(advanceHistoric(bars, 8, 2), { i: 8, skipped: [] });
  });
});
