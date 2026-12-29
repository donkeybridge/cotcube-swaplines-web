// Sessions = accounts: several markets (legs), each with its own hidden start day mapped to today; signal rules for
// the start days (some market has a signal today, another one within the next days); one new candle per market and
// real trading day (22:30 Berlin); the historic pause per market in zero time with that market's entry orders deleted
// beforehand; shared capital with margin and margin call; monthly checkpoints; bar dates shown as real calendar dates
// counting back from today; a list of sessions in the store. All rules are parameters pinned in session.start.
import { append, verifyChain } from './log.mjs';
import { apply, replay, equity, margin, checkpointDue, checkpointEvent } from './state.mjs';
import { rollovers, advanceHistoric, inPause, isOrderLocked, lastSettledDay, prevTradingDay, nextRollover } from './calendar.mjs';
import { holidays as holidaysOf } from './holidays.mjs';
import { saveEvents, loadEvents, setAnchor, anchors, anchorKey } from './store.mjs';
import { upcast } from './migrate.mjs';
import { STOP_DEFAULT } from './rules.mjs';
import { processBar, afterBar, exitsWhenFlat, autoExitSteps, autoExitReason, exitRule, entryClosed, entriesEnd, rollBetween, contractEnds, candlesToContractEnd } from './orders.mjs';

export const ROLL_ALARM = 5; // candles before the contract end from which an open position raises the roll alarm
export const HISTORY = 320; // bars before the start day, as in the chart's random-date window

export const DEFAULT_PARAMS = {
  markets: ['YM', 'ZN', 'E6', 'CL', 'GC', 'ZS'],          // one per group: indices, rates, currencies, energy, metals, grains
  signals: { today: 1, soon: 1, soonDays: 3 },            // markets with a signal today / within the next soonDays days
  marginCall: { maintenance: 0.9, mode: 'deadline' },     // deadline | immediate | warn
  fee: 2.5,                                               // USD per contract and side
  range: { from: '2015-01-01', to: '2025-12-31' },
  history: HISTORY,
  exits: { days: 3, rule: STOP_DEFAULT },                 // automatic exit: last days of a contract, stop rule (rules.mjs)
};

// candidate start days: HISTORY bars before, not the last bar, not in the pause, inside the range; a market whose
// history starts too late for the range gets any possible day instead
function candidates(bars, { from, to, history }, keep = () => true) {
  const ok = i => i >= history && i < bars.length - 1 && !inPause(bars[i].d) && keep(i);
  let out = [];
  for (let i = 0; i < bars.length; i++) if (ok(i) && bars[i].d >= from && bars[i].d <= to) out.push(i);
  if (!out.length) for (let i = 0; i < bars.length; i++) if (ok(i)) out.push(i);
  return out;
}
const pickOne = (list, rng) => list[Math.min(list.length - 1, Math.floor(rng() * list.length))];
const rangeOf = p => ({ from: p.range?.from ?? DEFAULT_PARAMS.range.from, to: p.range?.to ?? DEFAULT_PARAMS.range.to, history: p.history ?? HISTORY });

export function pickHiddenDate(bars, rng, { from = DEFAULT_PARAMS.range.from, to = DEFAULT_PARAMS.range.to, history = HISTORY } = {}) {
  const c = candidates(bars, { from, to, history });
  if (!c.length) throw new Error(`zu wenig Kurse für eine Sitzung (mindestens ${history + 2} Tage nötig)`);
  return pickOne(c, rng);
}

// start days for all markets: [{ sym, i }]. markets: [{ sym, bars, signals: Set of signal day indices }]. The roles
// "signal today" and "signal within soonDays" go to randomly ordered markets that can fill them; the rest is random.
export function pickLegDates(markets, rng, params = DEFAULT_PARAMS) {
  const { today = 0, soon = 0, soonDays = 3 } = params.signals ?? {}, r = rangeOf(params);
  const cand = (m, role) => role === 'today' ? candidates(m.bars, r, i => m.signals.has(i))
    : candidates(m.bars, r, i => !m.signals.has(i) && Array.from({ length: soonDays }, (_, k) => i + k + 1).some(j => m.signals.has(j)));
  const order = [...markets];
  for (let k = order.length - 1; k > 0; k--) { const j = Math.floor(rng() * (k + 1)); [order[k], order[j]] = [order[j], order[k]]; }
  const roles = new Map();
  for (const role of [...Array(today).fill('today'), ...Array(soon).fill('soon')]) {
    const m = order.find(x => !roles.has(x.sym) && cand(x, role).length);
    if (!m) throw new Error(`Signalvorgabe nicht erfüllbar: kein weiterer Markt mit Signal ${role === 'today' ? 'heute' : `in den nächsten ${soonDays} Tagen`}`);
    roles.set(m.sym, role);
  }
  return markets.map(m => {
    const role = roles.get(m.sym);
    return { sym: m.sym, i: role ? pickOne(cand(m, role), rng) : pickHiddenDate(m.bars, rng, r) };
  });
}

// real holidays for the years a session can span (start year up to the year after `now`)
const realHolidays = (sets, startTs, now) => holidaysOf(sets ?? ['DE'], +startTs.slice(0, 4), now.getUTCFullYear() + 1);

function factorOn(rolls, d) {
  if (!rolls?.length) return 1;
  let f = rolls[0][3];
  for (const r of rolls) { if (r[0] <= d) f = r[3]; else break; }
  return f ?? 1;
}

// markets: [{ meta: { sym, tick, multiplier, marginPct }, bars, signals }]
export async function startSession({ id, markets, rng, now, startCapital, ruleset, data, params = {}, holidaySets = ['DE'] }) {
  if (!(startCapital > 0)) throw new Error('Startkapital muss positiv sein');
  const p = { ...DEFAULT_PARAMS, ...params };
  const days = pickLegDates(markets.map(m => ({ sym: m.meta.sym, bars: m.bars, signals: m.signals ?? new Set() })), rng, p);
  const legs = markets.map((m, k) => ({ market: m.meta.sym, asOf: { i: days[k].i, d: m.bars[days[k].i].d },
    multiplier: m.meta.multiplier, tick: m.meta.tick, marginPct: m.meta.marginPct ?? null }));
  const ev = [];
  ev.push(await append(ev, { session: id, ts: now.toISOString(), type: 'session.start',
    data: { startCapital, ruleset, data, params: p, holidays: holidaySets, legs } }));
  return ev;
}

// the next candle of one market: what the pause, the orders, the exits and the contract end do with it, in this order.
// get() = current state, add(type, data) appends an event and applies it. Returns the candle, null at the end of the
// data. Also drives the trades played through in the chart (play.mjs), so both always follow the same rules.
export async function candle(get, add, market, { bars, rolls }) {
  const s = get(), fee = s.params?.fee ?? DEFAULT_PARAMS.fee, all = async list => { for (const x of list) await add(x.type, x.data); };
  const day = s.legs[market].day, { i, skipped } = advanceHistoric(bars, day, 1);
  if (i === day) return null;
  if (skipped.length) {
    for (const o of Object.values(s.orders)) if (o.market === market && o.role === 'entry') await add('order.autocancel', { id: o.id, reason: 'Spielpause' });
    await add('pause.skip', { market, from: skipped[0], to: skipped.at(-1) });
  }
  const b = { ...bars[i], f: factorOn(rolls, bars[i].d) };
  // entries placed before this rule existed must not fill in the last candles of a contract either
  await all(entriesEnd(get(), market, bars, rolls));
  // standing orders of this market against the new bar, then the candle, then expiry and line orders
  const hits = processBar(get(), market, b, { fee });
  await all(hits);
  if (hits.some(x => x.type === 'fill')) await all(exitsWhenFlat(get(), market));
  await add('day.settle', { market, i, bar: { o: b.o, h: b.h, l: b.l, c: b.c, f: b.f } });
  await all(afterBar(get(), market, i));
  await all(entriesEnd(get(), market, bars, rolls));
  // automatic exit: stop to the last bar (switched on by the player, or in the last candles of the contract)
  await all(autoExitSteps(get(), market, bars, rolls));
  // last candle of the contract: whatever still stands ends with it (positions and orders are rolled consciously)
  if (rollBetween(bars, rolls, i, advanceHistoric(bars, i, 1).i)) await all(contractEnds(get(), market, b, { fee }));
  return b;
}

// append everything real time has brought since the last call. Per passed 22:30 and market: one day.settle (before
// that market's pause: order.autocancel for its standing entry orders, then pause.skip). Then the margin rules: a
// margin call from the previous close is settled at today's open (deadline: liquidate if still below maintenance,
// immediate: liquidate, warn: only lifted once the close is back above), and a new margin call is raised when the
// close is below maintenance. A checkpoint is appended at each new real month.
export async function sync(events, { markets, now }) {
  const start = upcast(events[0]), session = start.session, legs = start.data.legs; // older logs: lifted to v3
  const hs = realHolidays(start.data.holidays, start.ts, now);
  const times = rollovers(new Date(start.ts), now, { holidays: hs });
  const ev = [...events];
  let s = await replay(ev);
  const add = async (ts, type, data) => { const e = await append(ev, { session, ts, type, data }); ev.push(e); s = apply(s, e); };
  const mode = s.params?.marginCall?.mode ?? 'deadline';
  const settled = m => ev.filter(e => e.type === 'day.settle' && (e.data.market ?? legs[0].market) === m).length;
  const done = Math.max(0, ...legs.map(l => settled(l.market)));
  for (let k = done; k < times.length; k++) {
    const ts = times[k].toISOString(), pending = s.marginCall, opens = {}, factors = {};
    for (const l of legs) {
      const c = await candle(() => s, (type, data) => add(ts, type, data), l.market, markets[l.market]);
      if (c) { opens[l.market] = c.o; factors[l.market] = c.f; }
    }
    if (pending) {
      const short = equity(s, opens) < margin(s, opens).maintenance;
      if (mode === 'immediate' || (mode === 'deadline' && short)) {
        for (const leg of Object.values(s.legs)) {
          const q = leg.position.qty;
          if (q && opens[leg.market] != null) await add(ts, 'fill', { market: leg.market, orderId: null, side: q > 0 ? 'sell' : 'buy', qty: Math.abs(q), price: opens[leg.market], f: factors[leg.market], fee: 0, reason: 'margin' });
          if (q && opens[leg.market] != null) for (const x of exitsWhenFlat(s, leg.market)) await add(ts, x.type, x.data);
        }
        await add(ts, 'margin.clear', { reason: 'glattgestellt' });
      } else if (mode === 'deadline') await add(ts, 'margin.clear', { reason: 'Frist eingehalten' });
      else if (equity(s) >= margin(s).maintenance) await add(ts, 'margin.clear', { reason: 'wieder über der Erhaltungsmargin' });
    }
    const m = margin(s), eq = equity(s);
    if (!s.marginCall && m.initial > 0 && eq < m.maintenance) await add(ts, 'margin.call', { equity: eq, maintenance: m.maintenance, mode });
    if (checkpointDue(ev, ts)) ev.push(await checkpointEvent(ev, ts));
  }
  return ev;
}

// Practice accounts (params.practice, pinned in session.start) run on their own clock: it stands at the last candle
// (or the opening) and only moves when the next candle is asked for. Real-time accounts use the real time.
export const isPractice = events => !!events[0]?.data?.params?.practice;
export function sessionNow(events, real = new Date()) {
  if (!isPractice(events)) return real;
  return new Date((events.findLast(e => e.type === 'day.settle') ?? events[0]).ts);
}
// the next candle of all markets at once, only for practice accounts; there is no way back
export async function step(events, { markets }) {
  if (!isPractice(events)) throw new Error('Die nächste Kerze auf Knopfdruck gibt es nur im Übungskonto');
  const now = sessionNow(events), hs = realHolidays(events[0].data.holidays, events[0].ts, now);
  return sync(events, { markets, now: nextRollover(now, { holidays: hs }) });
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

// what the session screen shows: per market the bars up to today with real dates; the account with margin
export function sessionView(state, { markets, events, now }) {
  const start = upcast(events[0]), hs = realHolidays(start.data.holidays, start.ts, now);
  // the dates count back from today, the same for every market: one list for the longest history, cut per market
  const maxDay = Math.max(...start.data.legs.map(l => state.legs[l.market].day)), dates = displayDates(null, maxDay, { now, holidays: hs });
  const legs = start.data.legs.map(l => {
    const bars = markets[l.market].bars, leg = state.legs[l.market], labels = dates.slice(maxDay - leg.day);
    const left = candlesToContractEnd(bars, markets[l.market].rolls, leg.day), hasNext = !!markets[l.market].rolls?.some(r => r[0] > bars[Math.min(leg.day + 1, bars.length - 1)].d);
    return { market: l.market, position: { ...leg.position }, exitRule: exitRule(state, l.market), rollPlanned: !!state.rollPlan?.[l.market], autoExit: autoExitReason(state, l.market, bars, markets[l.market].rolls),
      rollIn: hasNext && leg.position.qty && left <= ROLL_ALARM ? left : null, pauseIn: upcomingPause(bars, leg.day),
      factor: factorOn(markets[l.market].rolls, bars[leg.day].d),
      ended: advanceHistoric(bars, leg.day, 1).i === leg.day, contractLeft: left, entryClosed: entryClosed(state, l.market, bars, markets[l.market].rolls),
      bars: bars.slice(0, leg.day + 1).map((b, j) => ({ d: labels[j], o: b.o, h: b.h, l: b.l, c: b.c })) };
  });
  const eq = equity(state), m = margin(state);
  return {
    session: start.session, startCapital: start.data.startCapital, today: lastSettledDay(now, { holidays: hs }), legs,
    cash: state.cash, equity: eq, margin: { initial: m.initial, maintenance: m.maintenance, free: eq - m.initial },
    marginCall: state.marginCall, orders: Object.values(state.orders), stash: Object.values(state.stash),
    practice: isPractice(events), locked: !isPractice(events) && isOrderLocked(now, { holidays: hs }), ended: legs.every(l => l.ended),
  };
}

// list of sessions under "sessions": { id, markets, startCapital, startedAt }, one entry per session
export async function listSessions(store) {
  return ((await store.get('sessions')) ?? []).sort((a, b) => a.startedAt.localeCompare(b.startedAt));
}

// write the events (from seq `from` on: only the months they touch) into their month chunks, move the anchor to the
// last hash, keep the list entry
export async function saveSession(store, anchorStore, events, { from = 0 } = {}) {
  const start = upcast(events[0]), id = start.session;
  await saveEvents(store, from ? events.slice(from) : events);
  await setAnchor(anchorStore, id, events.at(-1).hash);
  const list = (await store.get('sessions')) ?? [];
  if (!list.some(x => x.id === id)) {
    list.push({ id, markets: start.data.legs.map(l => l.market), startCapital: start.data.startCapital, startedAt: start.ts,
      ...(start.data.params?.practice ? { practice: true } : {}) });
    await store.set('sessions', list);
  }
}

// remove an account for good: its month chunks, its anchor history and its list entry
export async function deleteSession(store, anchorStore, id) {
  for (const k of await store.list(`uat/${id}/`)) await store.delete(k);
  await anchorStore.delete(anchorKey(id));
  const list = (await store.get('sessions')) ?? [];
  if (list.some(x => x.id === id)) await store.set('sessions', list.filter(x => x.id !== id));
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
