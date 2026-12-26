// 8. Holiday calendar: sets of real holidays (no new candle, no lock window); for now only the German set
// (nationwide public holidays). Movable feasts follow Easter Sunday.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { easterSunday, holidays, HOLIDAY_SETS } from '../core/holidays.mjs';
import { settledDays, isOrderLocked } from '../core/calendar.mjs';

describe('Feiertagskalender', () => {
  it('Ostersonntag (Gauß/Meeus) für bekannte Jahre', () => {
    assert.deepEqual(['2019', '2024', '2025', '2026', '2027', '2038'].map(y => easterSunday(+y)),
      ['2019-04-21', '2024-03-31', '2025-04-20', '2026-04-05', '2027-03-28', '2038-04-25']);
  });
  it('deutscher Satz 2026: bundesweite Feiertage', () => {
    assert.deepEqual(holidays(['DE'], 2026, 2026), [
      '2026-01-01', '2026-04-03', '2026-04-06', '2026-05-01', '2026-05-14',
      '2026-05-25', '2026-10-03', '2026-12-25', '2026-12-26']);
  });
  it('mehrere Jahre, sortiert, ohne Doppelte', () => {
    const h = holidays(['DE', 'DE'], 2025, 2027);
    assert.equal(h.length, 27);
    assert.deepEqual(h, [...new Set(h)].sort());
  });
  it('vorerst gibt es nur den deutschen Satz; unbekannte Sätze werden gemeldet', () => {
    assert.deepEqual(Object.keys(HOLIDAY_SETS), ['DE']);
    assert.throws(() => holidays(['XX'], 2026, 2026), /XX/);
  });
  it('Karfreitag 2026 (03.04.) zählt nicht als Handelstag und hat kein Sperrfenster', () => {
    const h = holidays(['DE'], 2026, 2026);
    const start = new Date('2026-04-01T10:00:00+02:00'), now = new Date('2026-04-07T23:00:00+02:00');
    // Mi 01., Do 02., (Fr 03. Feiertag), (Mo 06. Feiertag), Di 07. → 3 Kerzen
    assert.equal(settledDays(start, now, { holidays: h }), 3);
    assert.equal(isOrderLocked(new Date('2026-04-03T16:00:00+02:00'), { holidays: h }), false);
    assert.equal(isOrderLocked(new Date('2026-04-02T16:00:00+02:00'), { holidays: h }), true);
  });
});
