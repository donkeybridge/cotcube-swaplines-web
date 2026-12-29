# Quarter-hour bars from Barchart, per contract, for the time after the old collection in /var/cotcube/bardata/quarters
# (which ends in spring 2021 and is not touched). Same line format: CONTRACT,"YYYY-MM-DD HH:MM",day,open,high,low,close,volume
# (Chicago time; day = day of month of the trading day). One file per contract: $OUT/<SYM>/<M><YY>.csv.gz
# Loads the last DAYS days before the end of the contract month. Can be stopped and started again: expired contracts that
# are complete are skipped (list in $OUT/done.txt), running ones are continued from their last bar.
# Usage: python3.13 -I barchart_quarters.py [SYM ...]     (default: all markets with a roll rule)
import gzip, json, os, random, sys, time
from datetime import date, datetime, timedelta
from selenium import webdriver
from selenium.webdriver.firefox.options import Options
from selenium.webdriver.firefox.service import Service

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.environ.get("OUT", os.path.expanduser("~/swapdata/quarters"))
SKIP = {"GE", "BJ", "R6", "DL", "LS"}          # as in barchart_daily.py
SCALE = {"J6": 100}                             # yen: per 100 as in the daily files and the old collection
FIRST, DAYS, AHEAD, PAGE = 2021, 270, 3, 5000
MONTHS = "FGHJKMNQUVXZ"
URL = ("/proxies/timeseries/queryminutes.ashx?symbol={}&interval=15&maxrecords={}&start={}&end={}&volume=contract&order=asc"
       "&dividends=false&backadjust=false&daystoexpiration=1&contractroll=expiration")

def month_end(y, m):
    return (date(y + m // 12, m % 12 + 1, 1) - timedelta(days=1))

def contracts(sym, cycle, today):
    """all contracts of the cycle from FIRST on, up to AHEAD months of the cycle from today; newest first"""
    out, ahead = [], 0
    for y in range(FIRST, today.year + 3):
        for m in range(1, 13):
            if MONTHS[m - 1] not in cycle: continue
            end = month_end(y, m)
            if end >= today: ahead += 1
            if ahead > AHEAD: return out[::-1]
            out.append((sym, f"{MONTHS[m - 1]}{y % 100:02d}", end))
    return out[::-1]

def scaled(line, k):
    if not k: return line
    p = line.split(",")
    return ",".join(p[:2] + [f"{float(x) * k:.7g}" for x in p[2:6]] + p[6:])

class Feed:
    def __init__(self): self.open()

    def open(self):
        o = Options(); o.add_argument("-headless"); o.binary_location = "/usr/local/bin/firefox"
        self.d = webdriver.Firefox(options=o, service=Service("/usr/local/bin/geckodriver", log_output=os.devnull))
        self.d.set_page_load_timeout(90); self.d.set_script_timeout(90)
        self.d.get("https://www.barchart.com/futures/quotes/GCG27/overview"); time.sleep(8)

    def page(self, name, start, end):
        wait = 5
        for k in range(9):                       # 429 or network error: back off from 5 s, doubling up to 120 s
            try:
                r = self.d.execute_async_script("""
                  const cb = arguments[arguments.length - 1];
                  fetch(arguments[0], {credentials: 'include'})
                    .then(r => r.text().then(t => cb([r.status, t]))).catch(e => cb([0, String(e)]));""", URL.format(name, PAGE, start, end))
            except Exception as e: r = [0, str(e)]
            r = r or [0, "leere Antwort"]        # the page went away under the script
            if r[0] == 200:
                time.sleep(0.5 + random.random() * 0.4)
                return [l for l in r[1].splitlines() if l[:2] == "20" and l.count(",") == 6]
            if r[0] in (401, 403): raise SystemExit(f"{name}: Status {r[0]}, Barchart lehnt ab, Abbruch")
            time.sleep(wait); wait = min(wait * 2, 120)
            if r[0] == 0 and k % 3 == 1:         # the browser itself is the problem: a new one
                print(f"  {name}: Browser neu gestartet ({str(r[1])[:80]})", flush=True)
                try: self.d.quit()
                except Exception: pass
                self.open()
        return None                              # no answer: try again in the next run

def main():
    want, today = set(sys.argv[1:]), date.today()
    spec = json.load(open(os.path.join(HERE, "contracts.json")))
    todo = [c for s, v in spec.items() if not s.startswith("_") and s not in SKIP and "roll" in v and (not want or s in want)
            for c in contracts(s, v["roll"]["cycle"], today)]
    os.makedirs(OUT, exist_ok=True); donef = os.path.join(OUT, "done.txt")
    done = set(open(donef).read().split()) if os.path.exists(donef) else set()
    todo = [c for c in todo if c[0] + c[1] not in done]
    print(f"{datetime.now():%F %T} {len(todo)} Kontrakte offen, {len(done)} fertig", flush=True)
    feed, rows, t0 = Feed(), 0, time.time()
    try:
        for i, (sym, my, last) in enumerate(todo, 1):
            name, f = sym + my, os.path.join(OUT, sym, my + ".csv.gz"); bars = {}
            if os.path.exists(f):
                for l in gzip.open(f, "rt"): p = l.rstrip("\n").split(",", 1)[1]; bars[p[:16]] = p
            had = max(bars) if bars else ""
            start = had.replace("-", "").replace(" ", "").replace(":", "")[:12] + "00" if had else f"{last - timedelta(days=DAYS):%Y%m%d}000000"
            end, ok = f"{last + timedelta(days=1):%Y%m%d}000000", True
            while True:                          # the feed returns the newest PAGE bars of the range: go backwards
                L = feed.page(name, start, end)
                if L is None: ok = False; break
                for l in L: bars[l[:16]] = scaled(l, SCALE.get(sym))
                if len(L) < PAGE: break
                e = L[0][:16].replace("-", "").replace(" ", "").replace(":", "") + "00"
                if e >= end: break
                end = e
            if not ok: print(f"  {name}: keine Antwort, später erneut", flush=True); continue
            if bars:
                if last >= today: bars.pop(max(bars))   # the bar still running; it is loaded again next time
                os.makedirs(os.path.dirname(f), exist_ok=True)
                with gzip.open(f + ".tmp", "wt") as g: g.writelines(f"{name},{bars[k]}\n" for k in sorted(bars))
                os.replace(f + ".tmp", f)
            if last < today - timedelta(days=5): open(donef, "a").write(name + "\n")
            rows += len(bars)
            if i % 20 == 0 or not bars:
                print(f"{datetime.now():%T} {i}/{len(todo)} {name}: {len(bars)} Kerzen {min(bars)[:10] if bars else '-'} bis {max(bars)[:10] if bars else '-'}, "
                      f"zusammen {rows}, noch etwa {(time.time() - t0) / i * (len(todo) - i) / 60:.0f} min", flush=True)
    finally: feed.d.quit()
    print(f"{datetime.now():%F %T} fertig, {rows} Kerzen", flush=True)

main()
