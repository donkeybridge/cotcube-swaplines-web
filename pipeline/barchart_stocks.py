# Daily bars of shares and ETFs from Barchart: one file per symbol, $OUT/bars/<SYMBOL>.csv.gz, lines "date,open,high,low,close,volume".
# Prices are adjusted for splits, not for dividends (the lines are drawn on the prices people see).
# $OUT/list.csv: symbol,name,index,sector (US as is, Xetra "SAP.D.DX"). Loaded symbols are skipped, unknown ones go to unknown.txt.
# Usage: python3.13 -I barchart_stocks.py            OUT= other folder (default ~/swapdata/stocks)
import csv, gzip, os, random, time
from datetime import date, datetime, timedelta
from selenium import webdriver
from selenium.webdriver.firefox.options import Options
from selenium.webdriver.firefox.service import Service

OUT = os.environ.get("OUT", os.path.expanduser("~/swapdata/stocks"))
PAGE, FROM = 5000, "20000101"
URL = "/proxies/timeseries/queryeod.ashx?symbol={}&data=daily&maxrecords={}&start={}&end={}&volume=total&order=asc&dividends=false&backadjust=false"

def browser():
    o = Options(); o.add_argument("-headless"); o.binary_location = "/usr/local/bin/firefox"
    d = webdriver.Firefox(options=o, service=Service("/usr/local/bin/geckodriver", log_output=os.devnull))
    d.set_page_load_timeout(90); d.set_script_timeout(90)
    d.get("https://www.barchart.com/stocks/quotes/AAPL/overview"); time.sleep(8)
    return d

def page(d, sym, end):
    wait = 5
    for _ in range(9):
        try:
            r = d.execute_async_script("""const cb = arguments[1];
              fetch(arguments[0], {credentials: 'include'}).then(r => r.text().then(t => cb([r.status, t]))).catch(e => cb([0, String(e)]));""",
              URL.format(sym, PAGE, FROM, end)) or [0, ""]
        except Exception as e: r = [0, str(e)]
        if r[0] == 200:
            time.sleep(0.6 + random.random() * 0.4)
            return [l.split(",", 1)[1] for l in r[1].splitlines() if l.startswith(sym + ",") and l.count(",") >= 6]
        if r[0] in (401, 403): raise SystemExit(f"{sym}: Status {r[0]}, Barchart lehnt ab, Abbruch")
        time.sleep(wait); wait = min(wait * 2, 120)
    return None

def main():
    os.makedirs(OUT + "/bars", exist_ok=True); unk = OUT + "/unknown.txt"
    bad = set(open(unk).read().split()) if os.path.exists(unk) else set()
    todo = [r["symbol"] for r in csv.DictReader(open(OUT + "/list.csv"))]
    todo = [s for s in todo if s not in bad and not os.path.exists(f"{OUT}/bars/{s}.csv.gz")]
    d, t0 = browser(), time.time()
    print(f"{datetime.now():%F %T} {len(todo)} offen", flush=True)
    try:
        for i, s in enumerate(todo, 1):
            bars, end = {}, f"{date.today() - timedelta(days=0):%Y%m%d}"
            while True:
                L = page(d, s, end)
                if L is None: break
                for l in L: bars[l[:10]] = l
                if len(L) < PAGE or L[0][:10].replace("-", "") >= end: break
                end = L[0][:10].replace("-", "")
            if L is None: print(f"  {s}: keine Antwort, später erneut", flush=True); continue
            bars.pop(date.today().isoformat(), None)      # the running day
            if not bars: open(unk, "a").write(s + "\n"); print(f"  {s}: unbekannt", flush=True); continue
            f = f"{OUT}/bars/{s}.csv.gz"
            with gzip.open(f + ".tmp", "wt") as g: g.writelines(bars[k] + "\n" for k in sorted(bars))
            os.replace(f + ".tmp", f)
            if i % 25 == 0: print(f"{datetime.now():%T} {i}/{len(todo)} {s}: {len(bars)} Tage ab {min(bars)}, noch etwa {(time.time() - t0) / i * (len(todo) - i) / 60:.0f} min", flush=True)
    finally: d.quit()
    print(f"{datetime.now():%F %T} fertig", flush=True)

main()
