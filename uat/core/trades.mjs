// Accounting in R after Van Tharp (phase 7). Trades are derived from the event log, nothing extra is stored:
// a trade runs flat to flat per market; 1 R = sum over its entry fills of |fill − protective stop| × qty, in nominal $
// (adjusted price difference / adjustment factor × multiplier); R stays fixed once set (trailing does not change it);
// result = realised P&L − fees; R multiple = result / risk. Rule breaks: the protective stop moved further away than
// it was placed, or deleted while the position is open. A fill without a protective stop leaves R unknown.
import { upcastAll } from './migrate.mjs';

const EPS = 1e-9;

// position size for pct % of the cash: contracts in steps of 0.01, rounded down. Adjusted prices: factor of the bar.
export function riskSize({ cash, pct = 1, entry, stop, multiplier, factor = 1 }) {
  const budget = cash * pct / 100, perContract = Math.abs(entry - stop) / (factor || 1) * multiplier;
  const qty = perContract > EPS ? Math.floor(budget / perContract * 100 + 1e-7) / 100 : 0;
  return { budget, perContract, qty };
}

export function trades(events) {
  const evs = upcastAll(events), start = evs.find(e => e.type === 'session.start');
  const mult = Object.fromEntries((start?.data.legs ?? []).map(l => [l.market, l.multiplier]));
  const orders = {}, factor = {}, open = {}, out = [];
  let ruleset = start?.data.ruleset ?? 1; // ruleset 1 counted adjusted points (no factor), see state.mjs nominal
  const newTrade = (m, side, ts) => { const t = { market: m, side, opened: ts, closed: null, open: true, qty: 0, avg: 0,
    entries: [], exits: [], risk: 0, riskKnown: true, pnl: 0, fees: 0, r: null, rolls: 0, violations: [] }; out.push(t); open[m] = t; return t; };
  const tradeOfOrder = o => o && open[o.market] && (o.parent || o.role === 'exit') ? open[o.market] : null;
  const protective = o => o && o.type === 'stop' && o.role === 'exit';

  for (const e of evs) {
    const d = e.data;
    switch (e.type) {
      case 'order.place': orders[d.id] = { ...d, initial: d.price }; break;
      case 'order.modify': {
        const o = orders[d.id];
        if (!o) break;
        const t = tradeOfOrder(o);
        if (d.price != null && !d.auto && t && protective(o)) {
          const worse = t.side === 'long' ? d.price < o.initial - EPS : d.price > o.initial + EPS;
          if (worse) t.violations.push({ kind: 'Stop weiter weg', ts: e.ts, order: d.id, from: o.initial, to: d.price });
        }
        Object.assign(o, d);
        break;
      }
      case 'order.cancel': case 'order.autocancel': {
        const o = orders[d.id], t = tradeOfOrder(o);
        if (t && protective(o) && d.reason !== 'OCO' && e.type === 'order.cancel') t.violations.push({ kind: 'Stop gelöscht', ts: e.ts, order: d.id });
        delete orders[d.id];
        break;
      }
      case 'day.settle': if (d.bar?.f != null) factor[d.market] = d.bar.f; break;
      case 'ruleset.change': ruleset = d.to; break;
      // a roll does not end the trade: result so far with the old factor, the rest counts from the last close on
      case 'position.roll': {
        const t = open[d.market], f = ruleset >= 2 ? d.f ?? factor[d.market] ?? 1 : 1;
        if (!t) break;
        t.pnl += (d.price - t.avg) / f * t.qty * (mult[d.market] ?? 1); t.avg = d.price; t.fees += d.fee; t.rolls++;
        break;
      }
      case 'fill': {
        const m = d.market, f = ruleset >= 2 ? d.f ?? factor[m] ?? 1 : 1, mu = mult[m] ?? 1, signed = d.side === 'buy' ? d.qty : -d.qty, o = orders[d.orderId];
        let t = open[m], rest = signed;
        if (t && Math.sign(t.qty) !== Math.sign(signed)) {
          const closing = Math.min(Math.abs(signed), Math.abs(t.qty));
          t.pnl += (d.price - t.avg) / f * closing * Math.sign(t.qty) * mu;
          t.exits.push({ ts: e.ts, price: d.price, qty: closing, reason: d.reason ?? null });
          t.fees += d.fee * closing / Math.abs(signed);
          t.qty += Math.sign(signed) * closing; rest = signed - Math.sign(signed) * closing;
          if (Math.abs(t.qty) < EPS) { t.qty = 0; t.open = false; t.closed = e.ts; delete open[m]; }
          if (Math.abs(rest) < EPS) break;
          t = null;
        }
        if (!t) t = newTrade(m, rest > 0 ? 'long' : 'short', e.ts);
        const q = Math.abs(rest);
        t.avg = (t.avg * Math.abs(t.qty) + d.price * q) / (Math.abs(t.qty) + q); t.qty += rest;
        t.fees += d.fee * q / Math.abs(signed);
        t.entries.push({ ts: e.ts, price: d.price, qty: q, protect: o?.protect ?? null });
        // the stop belongs to the order that opened this part; a flip by an exit order has none
        if (o?.protect != null && Math.abs(rest - signed) < EPS) t.risk += Math.abs(d.price - o.protect) / f * q * mu;
        else t.riskKnown = false;
        if (o && o.qty - d.qty < EPS) delete orders[d.orderId]; else if (o) o.qty -= d.qty;
        break;
      }
    }
  }
  for (const t of out) {
    const net = t.pnl - t.fees;
    t.r = !t.open && t.riskKnown && t.risk > EPS ? net / t.risk : null;
    delete t.riskKnown; delete t.avg;
    t.risk = round(t.risk); t.pnl = round(t.pnl); t.fees = round(t.fees);
  }
  return out;
}
const round = x => Math.round(x * 1e6) / 1e6;

// statistics over closed trades with a known R: n, sum, hit rate, average win / loss, expectancy, standard deviation,
// SQN = expectancy / sd × √min(n, 100), max drawdown in R from the running high (start 0), the R list for a chart
export function stats(list) {
  const closed = list.filter(t => !t.open), rs = closed.filter(t => t.r != null).map(t => t.r), n = rs.length;
  const sum = rs.reduce((a, b) => a + b, 0), mean = n ? sum / n : null;
  const wins = rs.filter(r => r > 0), losses = rs.filter(r => r <= 0);
  const sd = n > 1 ? Math.sqrt(rs.reduce((a, r) => a + (r - mean) ** 2, 0) / (n - 1)) : null;
  let peak = 0, cum = 0, maxDD = 0;
  for (const r of rs) { cum += r; peak = Math.max(peak, cum); maxDD = Math.max(maxDD, peak - cum); }
  return {
    n, sumR: sum, winRate: n ? wins.length / n : null,
    avgWin: wins.length ? wins.reduce((a, b) => a + b, 0) / wins.length : null,
    avgLoss: losses.length ? losses.reduce((a, b) => a + b, 0) / losses.length : null,
    expectancy: mean, sd, sqn: sd > EPS ? mean / sd * Math.sqrt(Math.min(n, 100)) : null, maxDD,
    unknownR: closed.length - n, openTrades: list.length - closed.length, rs,
  };
}
