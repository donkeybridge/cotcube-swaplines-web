// Sessions: hidden random start day, one new candle per real trading day (22:30 Berlin), the historic pause passed
// in zero time with entry orders deleted beforehand, monthly checkpoints, bar dates shown as real calendar dates
// counting back from today, and a list of sessions in the store (several side by side).
import { append, verifyChain } from './log.mjs';
import { apply, replay, equity, checkpointDue, checkpointEvent } from './state.mjs';
import { rollovers, advanceHistoric, inPause, isOrderLocked, lastSettledDay, prevTradingDay } from './calendar.mjs';
import { holidays as holidaysOf } from './holidays.mjs';
import { saveEvents, loadEvents, setAnchor, anchors } from './store.mjs';

export const HISTORY = 320; // bars before the start day, as in the chart's random-date window

// random trading day in [from, to] with HISTORY bars before it, not in the pause and not the last bar; a market whose
// history starts too late for the range gets the first possible days after the lead-in instead
export function pickHiddenDate(bars, rng, { from = '2010-01-01', to = '2020-12-31', history = HISTORY } = {}) {
  const ok = i => i >= history && i < bars.length - 1 && !inPause(bars[i].d);
  let cand = [];
  for (let i = 0; i < bars.length; i++) if (ok(i) && bars[i].d >= from && bars[i].d <= to) cand.push(i);
  if (!cand.length) for (let i = 0; i < bars.length; i++) if (ok(i)) cand.push(i);
  if (!cand.length) throw new Error(`zu wenig Kurse für eine Sitzung (mindestens ${history + 2} Tage nötig)`);
  return cand[Math.min(cand.length - 1, Math.floor(rng() * cand.length))];
}

// real holidays for the years a session can span (start year up to the year after `now`)
const realHolidays = (sets, startTs, now) => holidaysOf(sets ?? ['DE'], +startTs.slice(0, 4), now.getUTCFullYear() + 1);

function factorOn(rolls, d) {
  if (!rolls?.length) return 1;
  let f = rolls[0][3];
  for (const r of rolls) { if (r[0] <= d) f = r[3]; else break; }
  return f ?? 1;
}

export async function startSession({ id, meta, bars, rng, now, startCapital, ruleset, data, holidaySets = ['DE'] }) {
  if (!(startCapital > 0)) throw new Error('Startkapital muss positiv sein');
  const i = pickHiddenDate(bars, rng);
  const ev = [];
  ev.push(await append(ev, { session: id, ts: now.toISOString(), type: 'session.start', data: {
    startCapital, market: meta.sym, multiplier: meta.multiplier, tick: meta.tick, ruleset, data,
    asOf: { i, d: bars[i].d }, holidays: holidaySets } }));
  return ev;
}

// append everything that real time has brought since the last call: per passed 22:30 one day.settle (before a pause:
// order.autocancel for standing entry orders, then pause.skip), and a checkpoint at each new real month
export async function sync(events, { bars, meta, now }) {
  const start = events[0], session = start.session;
  const hs = realHolidays(start.data.holidays, start.ts, now);
  const times = rollovers(new Date(start.ts), now, { holidays: hs });
  const ev = [...events];
  let s = await replay(ev);
  const add = async (ts, type, data) => { const e = await append(ev, { session, ts, type, data }); ev.push(e); s = apply(s, e); };
  for (let k = ev.filter(e => e.type === 'day.settle').length; k < times.length; k++) {
    const ts = times[k].toISOString(), { i, skipped } = advanceHistoric(bars, s.day, 1);
    if (i === s.day) break; // end of data
    if (skipped.length) {
      for (const o of Object.values(s.orders)) if (o.role === 'entry') await add(ts, 'order.autocancel', { id: o.id, reason: 'Spielpause' });
      await add(ts, 'pause.skip', { from: skipped[0], to: skipped.at(-1) });
    }
    const b = bars[i];
    await add(ts, 'day.settle', { i, bar: { o: b.o, h: b.h, l: b.l, c: b.c, f: factorOn(meta.rolls, b.d) } });
    if (checkpointDue(ev, ts)) ev.push(await checkpointEvent(ev, ts));
  }
  return ev;
}

// trading days until the first pause day within the next `look` bars (1 = the next candle is in the pause), or null
export function upcomingPause(bars, day, look = 5) {
  for (let n = 1; n <= look && day + n < bars.length; n++) if (inPause(bars[day + n].d)) return n;
  return null;
}

// real calendar dates for bars 0..day: the current bar is the last real trading day whose 22:30 has passed, older
// bars go back one real trading day each (the hidden historic date never reaches the screen)
export function displayDates(bars, day, { now, holidays = [] }) {
  const out = new Array(day + 1);
  out[day] = lastSettledDay(now, { holidays });
  for (let j = day - 1; j >= 0; j--) out[j] = prevTradingDay(out[j + 1], holidays);
  return out;
}

// what the session screen shows: bars up to today with real dates, account, lock window, pause notice, end of data
export function sessionView(state, { bars, events, now }) {
  const start = events[0], hs = realHolidays(start.data.holidays, start.ts, now), day = state.day;
  const labels = displayDates(bars, day, { now, holidays: hs });
  return {
    session: start.session, market: start.data.market, startCapital: start.data.startCapital,
    bars: bars.slice(0, day + 1).map((b, j) => ({ d: labels[j], o: b.o, h: b.h, l: b.l, c: b.c })),
    cash: state.cash, equity: equity(state), position: { ...state.position }, orders: Object.values(state.orders),
    stash: Object.values(state.stash), locked: isOrderLocked(now, { holidays: hs }),
    pauseIn: upcomingPause(bars, day), ended: advanceHistoric(bars, day, 1).i === day,
  };
}

// list of sessions under "sessions": { id, market, startCapital, startedAt }, one entry per session
export async function listSessions(store) {
  return ((await store.get('sessions')) ?? []).sort((a, b) => a.startedAt.localeCompare(b.startedAt));
}

// write the events into their month chunks, move the anchor to the last hash, keep the list entry
export async function saveSession(store, anchorStore, events) {
  const start = events[0], id = start.session;
  await saveEvents(store, events);
  await setAnchor(anchorStore, id, events.at(-1).hash);
  const list = (await store.get('sessions')) ?? [];
  if (!list.some(x => x.id === id)) {
    list.push({ id, market: start.data.market, startCapital: start.data.startCapital, startedAt: start.ts });
    await store.set('sessions', list);
  }
}

// load and check: the chain must be intact; the last hash must be the anchor, or an earlier one (notice)
export async function openSession(store, anchorStore, id) {
  const events = await loadEvents(store, id);
  if (!events.length) throw new Error(`Sitzung ${id} nicht gefunden`);
  const check = await verifyChain(events);
  if (!check.ok) throw new Error(`Kette beschädigt bei Ereignis ${check.at}: ${check.reason}`);
  const list = await anchors(anchorStore, id), last = events.at(-1).hash;
  if (!list.length) return { events, notice: 'kein Anker für diese Sitzung bekannt' };
  if (list.at(-1) === last) return { events, notice: null };
  if (list.includes(last)) return { events, notice: `Lokaler Stand ist älter als der Anker (${list.length - 1 - list.indexOf(last)} Schritte zurück)` };
  throw new Error('letzter Hash war nie ein Anker');
}
