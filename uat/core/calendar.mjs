// Real-time clock and calendars: Berlin time, order lock window, settled real trading days (new candle at 22:30),
// historic pause window 24.12.–01.01. skipped in zero time.
const fmt = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Berlin', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23', weekday: 'short' });
const DOW = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

export function berlin(date) {
  const p = Object.fromEntries(fmt.formatToParts(date).map(x => [x.type, x.value]));
  return { ymd: `${p.year}-${p.month}-${p.day}`, hm: `${p.hour}:${p.minute}`, dow: DOW[p.weekday] };
}
const isTradingDay = (b, holidays) => b.dow >= 1 && b.dow <= 5 && !holidays.includes(b.ymd);

export function isOrderLocked(now, { from = '15:30', to = '22:30', holidays = [] } = {}) {
  const b = berlin(now);
  return isTradingDay(b, holidays) && b.hm >= from && b.hm < to;
}

// number of real trading days whose cutoff (22:30 Berlin) lies after `start` and at or before `now`
export function settledDays(start, now, { cutoff = '22:30', holidays = [] } = {}) {
  let n = 0;
  const s = berlin(start);
  // walk calendar days by noon UTC to stay clear of DST edges
  for (let t = Date.parse(s.ymd + 'T12:00:00Z'); t <= now.getTime() + 86400000; t += 86400000) {
    const day = new Date(t).toISOString().slice(0, 10), b = { ...berlin(new Date(t)), ymd: day };
    if (!isTradingDay(b, holidays)) continue;
    if (day === s.ymd && s.hm >= cutoff) continue;
    const nb = berlin(now);
    if (day < nb.ymd || (day === nb.ymd && nb.hm >= cutoff)) n++;
  }
  return n;
}

// moment of `cutoff` Berlin time on calendar day ymd (CET or CEST, whichever gives that local time)
function cutoffAt(ymd, cutoff) {
  for (const off of [1, 2]) {
    const t = new Date(Date.parse(`${ymd}T${cutoff}:00Z`) - off * 3600000), b = berlin(t);
    if (b.ymd === ymd && b.hm === cutoff) return t;
  }
  throw new Error(`keine Uhrzeit ${cutoff} am ${ymd}`);
}

// the cutoffs counted by settledDays, as Dates (one new candle each)
export function rollovers(start, now, { cutoff = '22:30', holidays = [] } = {}) {
  const out = [], s = berlin(start), nb = berlin(now);
  for (let t = Date.parse(s.ymd + 'T12:00:00Z'); t <= now.getTime() + 86400000; t += 86400000) {
    const day = new Date(t).toISOString().slice(0, 10), b = { ...berlin(new Date(t)), ymd: day };
    if (!isTradingDay(b, holidays)) continue;
    if (day === s.ymd && s.hm >= cutoff) continue;
    if (day < nb.ymd || (day === nb.ymd && nb.hm >= cutoff)) out.push(cutoffAt(day, cutoff));
  }
  return out;
}

// the next cutoff after `now` (for a countdown to the next candle)
export function nextRollover(now, { cutoff = '22:30', holidays = [] } = {}) {
  const b = berlin(now), open = d => { const w = new Date(d + 'T12:00:00Z').getUTCDay(); return w >= 1 && w <= 5 && !holidays.includes(d); };
  let ymd = b.ymd;
  if (!(open(ymd) && b.hm < cutoff)) {
    do { ymd = new Date(Date.parse(ymd + 'T12:00:00Z') + 86400000).toISOString().slice(0, 10); } while (!open(ymd));
  }
  return cutoffAt(ymd, cutoff);
}

// last real trading day whose cutoff has passed at `now`, and the trading day before a given one
export function lastSettledDay(now, { cutoff = '22:30', holidays = [] } = {}) {
  const b = berlin(now);
  return isTradingDay(b, holidays) && b.hm >= cutoff ? b.ymd : prevTradingDay(b.ymd, holidays);
}
export function prevTradingDay(ymd, holidays = []) {
  let t = Date.parse(ymd + 'T12:00:00Z');
  for (;;) {
    t -= 86400000;
    const d = new Date(t), w = d.getUTCDay(), s = d.toISOString().slice(0, 10);
    if (w >= 1 && w <= 5 && !holidays.includes(s)) return s;
  }
}

export const inPause =ymd => { const md = ymd.slice(5); return md >= '12-24' || md <= '01-01'; };

// move n counted historic trading days forward; days in the pause window are passed in zero time and reported
export function advanceHistoric(bars, i, n) {
  const skipped = [];
  let k = i, left = n;
  while (left > 0 && k < bars.length - 1) {
    k++;
    if (inPause(bars[k].d)) { skipped.push(k); continue; }
    left--;
  }
  // a run of pause days at the very end cannot be left: stay on the last non-skipped day
  if (left > 0 && skipped.length && skipped.at(-1) === k) { k = i; skipped.length = 0; }
  return { i: k, skipped };
}
