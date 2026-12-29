#!/usr/bin/env python3
"""Rohdaten für die Termine (Phase 8): Fed-Sitzungen, Leitzins, EIA-Lager, Konjunkturreihen mit allen Datenständen.

Ziel ~/swapdata/events/{fed,eia,vint}. Schlüssel FRED= und EIA= in ~/.config/cotcube/keys, werden nie ausgegeben.
vint: je Beobachtung alle damals gültigen Werte [Monat, gültig ab, gültig bis, Wert]; damit lässt sich die Veränderung zum
Vormonat so rechnen, wie sie am Tag der Meldung aussah. Verarbeitung: build_events.py.
Mit „sitzungen“ als Argument nur die Fed-Termine.
"""
import datetime as dt, json, os, re, ssl, sys, time, urllib.parse, urllib.request

BASE = os.path.expanduser('~/swapdata/events/')
KEYS = dict(l.strip().split('=', 1) for l in open(os.path.expanduser('~/.config/cotcube/keys')) if '=' in l)
CTX = ssl.create_default_context(cafile='/etc/ssl/cert.pem' if os.path.exists('/etc/ssl/cert.pem') else None)
VINT = ['PAYEMS', 'CPIAUCNS', 'CPILFENS', 'GDPC1', 'PPIFIS', 'RSAFS', 'INDPRO', 'PCEPI', 'DGORDER']
EIA = {'gas': 'NG.NW2_EPG0_SWO_R48_BCF.W', 'crude': 'PET.WCESTUS1.W', 'gasoline': 'PET.WGTSTUS1.W', 'distillate': 'PET.WDISTUS1.W'}
MON = {m: i + 1 for i, m in enumerate('january february march april may june july august september october november december'.split())}


def get(url, headers={}):
    for wait in (2, 10, 30, 90):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers={'User-Agent': 'curl/8', **headers}), timeout=90, context=CTX) as r:
                time.sleep(0.7)
                return r.read().decode('utf8', 'replace')
        except Exception as e:   # ohne die Adresse, sie enthält den Schlüssel
            print('  Fehler', type(e).__name__, getattr(e, 'code', ''), flush=True)
            time.sleep(wait)
    raise SystemExit('Abruf gescheitert')


def fred(path, **q):
    return json.loads(get(f'https://api.stlouisfed.org/fred/{path}?' + urllib.parse.urlencode({**q, 'api_key': KEYS['FRED'].strip(), 'file_type': 'json'})))


def save(rel, data):
    os.makedirs(os.path.dirname(BASE + rel), exist_ok=True)
    with open(BASE + rel + '.teil', 'w') as f:
        json.dump(data, f, ensure_ascii=False)
    os.replace(BASE + rel + '.teil', BASE + rel)
    print(rel, len(data), flush=True)


def month(s):
    return next(v for k, v in MON.items() if k.startswith(s.strip().lower()[:3]))


def last_day(year, months, days):
    """letzter Sitzungstag: ('April/May', '30-1') oder ('January', '27-28')"""
    return dt.date(year, month(re.split(r'[/ ]', months)[-1]), int(re.findall(r'\d+', days)[-1])).isoformat()


def meetings():
    """geplante Sitzungen; Telefonkonferenzen und Sondersitzungen bleiben weg (die Zinsschritte daraus kennt der Leitzins)"""
    out, this = [], dt.date.today().year
    for y in range(2000, this - 5):
        html = get(f'https://www.federalreserve.gov/monetarypolicy/fomchistorical{y}.htm')
        for t in re.findall(r'<h5[^>]*>\s*([^<]*)', html):
            # „July 31-August 1 Meeting“, „Jan/Feb 31-1 Meeting“, „March 14-15 Meeting“, „May 6 Meeting“
            m = re.match(r'([A-Za-z/]+) (\d+)(?:-(?:([A-Z][a-z]+) )?(\d+))?\s+Meeting - \d{4}', t.strip())
            if m:
                out.append(dt.date(y, month((m[3] or m[1]).split('/')[-1]), int(m[4] or m[2])).isoformat())
    html = get('https://www.federalreserve.gov/monetarypolicy/fomccalendars.htm')
    parts = re.split(r'(\d{4}) FOMC Meetings', html)
    for y, body in zip(parts[1::2], parts[2::2]):
        for mo, da in re.findall(r'fomc-meeting__month[^>]*>\s*<strong>([^<]+)</strong>.*?fomc-meeting__date[^>]*>\s*([^<]+)<', body, re.S):
            if 'unscheduled' in da or 'notation' in da or 'cancel' in da:
                continue
            out.append(last_day(int(y), mo, da))
    return sorted(d for d in set(out) if (dt.date.fromisoformat(d) + dt.timedelta(1)).isoformat() not in out)   # 2003: 15. und 16. September


save('fed/meetings.json', meetings())
if sys.argv[1:] == ['sitzungen']:
    sys.exit()
save('fed/target.json', {s: [[o['date'], float(o['value'])] for o in fred('series/observations', series_id=s, observation_start='1999-12-01')['observations'] if o['value'] != '.']
                         for s in ('DFEDTAR', 'DFEDTARU')})
for name, sid in EIA.items():
    d = json.loads(get('https://api.eia.gov/v2/seriesid/' + sid, {'X-Api-Key': KEYS['EIA'].strip(), 'Accept': 'application/json'}))['response']['data']
    save(f'eia/{name}.json', sorted([r['period'], float(r['value'])] for r in d if r['value'] is not None and r['period'] >= '1999-12-01'))
for sid in VINT:
    vint, off = [], 0
    while True:
        d = fred('series/vintagedates', series_id=sid, realtime_start='1999-01-01', realtime_end='9999-12-31', offset=off)
        vint += d['vintage_dates']; off += len(d['vintage_dates'])
        if not d['vintage_dates'] or off >= d['count']:
            break
    rows = []
    for k in range(0, len(vint), 1000):
        end = vint[k + 1000] if k + 1000 < len(vint) else '9999-12-31'
        off = 0
        while True:
            d = fred('series/observations', series_id=sid, observation_start='1998-01-01', realtime_start=vint[k], realtime_end=end, limit=100000, offset=off)
            rows += [[o['date'], o['realtime_start'], o['realtime_end'], float(o['value'])] for o in d['observations'] if o['value'] != '.']
            off += len(d['observations'])
            if not d['observations'] or off >= d['count']:
                break
    save(f'vint/{sid}.json', rows)
print('fertig')
