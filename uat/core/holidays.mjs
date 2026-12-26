// Holiday calendar: named sets of real holidays (days without a new candle and without the lock window).
// For now only 'DE' (nationwide public holidays in Germany); more sets can be added to HOLIDAY_SETS.

// Easter Sunday (anonymous Gregorian algorithm, Meeus/Jones/Butcher) as YYYY-MM-DD
export function easterSunday(y) {
  const a = y % 19, b = Math.floor(y / 100), c = y % 100, d = Math.floor(b / 4), e = b % 4;
  const f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31), day = ((h + l - 7 * m + 114) % 31) + 1;
  return `${y}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}
const shift = (ymd, days) => { const t = new Date(ymd + 'T12:00:00Z'); t.setUTCDate(t.getUTCDate() + days); return t.toISOString().slice(0, 10); };

export const HOLIDAY_SETS = {
  // Neujahr, Karfreitag, Ostermontag, Tag der Arbeit, Christi Himmelfahrt, Pfingstmontag, Tag der Deutschen
  // Einheit, 1. und 2. Weihnachtstag
  DE: y => {
    const e = easterSunday(y);
    return [`${y}-01-01`, shift(e, -2), shift(e, 1), `${y}-05-01`, shift(e, 39), shift(e, 50), `${y}-10-03`, `${y}-12-25`, `${y}-12-26`];
  },
};

// sorted list of holidays of the given sets for the years from..to
export function holidays(sets, from, to) {
  const out = new Set();
  for (const name of sets) {
    const set = HOLIDAY_SETS[name];
    if (!set) throw new Error(`unknown holiday set ${name}`);
    for (let y = from; y <= to; y++) set(y).forEach(d => out.add(d));
  }
  return [...out].sort();
}
