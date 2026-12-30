# Daily Barchart feed: headless Firefox (Selenium) opens barchart.com once, then fetches the last daily bars of the
# next contracts per market with an in-page fetch (same endpoint as the browser-console backfill scripts; direct
# HTTP is blocked). Only finished days are kept (date < today, right after midnight that is the day just closed).
# --heute keeps today's bar too: only for markets whose session is over (EOD early: grains, meats, softs).
# Writes rows "CONTRACT,date,open,high,low,close,volume,oi" as gzip; import with import_barchart.rb --write.
# Usage: python3.13 -I barchart_daily.py <out.csv.gz> [--heute] [SYM ...]   (default: all markets with a roll rule)
import gzip, json, os, random, sys, time
from datetime import date, timedelta
from selenium import webdriver
from selenium.webdriver.firefox.options import Options
from selenium.webdriver.firefox.service import Service

HERE = os.path.dirname(os.path.abspath(__file__))
SKIP = {"GE", "BJ", "R6", "DL", "LS"}          # as in run_scan.sh
AHEAD, RECORDS = 3, 10                          # contracts per market from the current month on, bars per contract
MONTHS = "FGHJKMNQUVXZ"
URL = ("/proxies/timeseries/queryeod.ashx?symbol={}&data=daily&maxrecords={}&volume=contract&order=asc"
       "&dividends=false&backadjust=false&daystoexpiration=1&contractroll=expiration")

def contracts(sym, cycle, today):
    """next AHEAD contracts of the cycle, starting with the current month"""
    out, y, m = [], today.year, today.month
    while len(out) < AHEAD:
        if MONTHS[m - 1] in cycle:
            out.append(f"{sym}{MONTHS[m - 1]}{y % 100:02d}")
        m += 1
        if m > 12:
            m, y = 1, y + 1
    return out

def main():
    out, want = sys.argv[1], set(sys.argv[2:]) - {'--heute'}
    if '--heute' in sys.argv and not want:
        raise SystemExit('--heute nur mit Märkten')
    spec = json.load(open(os.path.join(HERE, "contracts.json")))
    today = date.today()
    until = today if '--heute' in sys.argv else today - timedelta(1)
    syms = [s for s, c in spec.items() if not s.startswith("_") and s not in SKIP and "roll" in c and (not want or s in want)]
    todo = [c for s in syms for c in contracts(s, spec[s]["roll"]["cycle"], today)]

    o = Options(); o.add_argument("-headless"); o.binary_location = "/usr/local/bin/firefox"
    d = webdriver.Firefox(options=o, service=Service("/usr/local/bin/geckodriver", log_output=os.devnull))
    d.set_page_load_timeout(90); d.set_script_timeout(60)
    rows, bad = [], []
    try:
        d.get("https://www.barchart.com/futures/quotes/GCG27/overview")
        time.sleep(8)                            # let the bot check set its cookies
        for c in todo:
            wait = 5
            for _ in range(8):                   # 429: back off from 5 s, doubling up to 120 s
                r = d.execute_async_script("""
                  const cb = arguments[arguments.length - 1];
                  fetch(arguments[0], {credentials: 'include'})
                    .then(r => r.text().then(t => cb([r.status, t]))).catch(e => cb([0, String(e)]));""",
                  URL.format(c, RECORDS))
                if r[0] != 429:
                    break
                time.sleep(wait); wait = min(wait * 2, 120)
            got = [l for l in r[1].splitlines() if l.startswith(c + ",") and l.split(",")[1] <= until.isoformat()]
            rows += got
            if not got:
                bad.append(f"{c}:{r[0]}")
            time.sleep(0.4 + random.random() * 0.3)
    finally:
        d.quit()
    with gzip.open(out, "wt") as f:
        f.write("\n".join(rows) + f"\n#ohne-daten {' '.join(bad)}\n")
    print(f"{len(rows)} Zeilen aus {len(todo)} Kontrakten, ohne Daten: {len(bad)} {' '.join(bad[:20])}")

main()
