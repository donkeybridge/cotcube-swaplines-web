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

export const inPause = ymd => { const md = ymd.slice(5); return md >= '12-24' || md <= '01-01'; };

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
