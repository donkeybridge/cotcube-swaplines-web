#!/usr/bin/env python3
"""US macro releases for the event calendar (phase 8), as known back then, from ALFRED (FRED with vintages).

Per series: the release dates of its report and the values as first published (output_type 4 = initial release),
each with the day it became known. Later revisions are left out on purpose (look-ahead).
FOMC decisions are not taken from here (the daily H.15 series have no usable vintages): they come from the Fed's
own meeting calendar. ALFRED keeps vintages only from some date on (vintage_start, e.g. ICSA 2009, PPI 2014): for
periods before it, 'known' is that date and not the real release, so the calendar must use release_dates there.
Key: FRED=... in ~/.config/cotcube/keys (mode 600, never printed). Target $OUT (default ~/swapdata/events/alfred).
FRED allows 120 requests a minute; we stay well below. Existing files are skipped.
"""
import json, os, pathlib, ssl, sys, time, urllib.parse, urllib.request

SERIES = {  # id: (short name, criticality 1-3)
    'PAYEMS': ('Arbeitsmarkt: Beschäftigte ex Landwirtschaft', 3), 'UNRATE': ('Arbeitslosenquote', 3),
    'CPIAUCSL': ('Verbraucherpreise', 3), 'CPILFESL': ('Kerninflation', 3), 'GDPC1': ('BIP real', 2), 'PPIFIS': ('Erzeugerpreise', 2),
    'RSAFS': ('Einzelhandel', 2), 'ICSA': ('Erstanträge Arbeitslosenhilfe', 2), 'INDPRO': ('Industrieproduktion', 2),
    'PCEPI': ('PCE-Preise', 2), 'UMCSENT': ('Verbraucherstimmung Michigan', 1), 'HOUST': ('Baubeginne', 1),
    'DGORDER': ('Auftragseingang langlebige Güter', 1),
}
OUT = pathlib.Path(os.environ.get('OUT', pathlib.Path.home() / 'swapdata/events/alfred'))
KEY = next(l.split('=', 1)[1].strip().strip('"') for l in open(pathlib.Path.home() / '.config/cotcube/keys') if l.startswith('FRED='))
# FreeBSD: Python's OpenSSL does not look at the system CA bundle by itself
CTX = ssl.create_default_context(cafile='/etc/ssl/cert.pem' if os.path.exists('/etc/ssl/cert.pem') else None)
ALL = {'realtime_start': '1776-07-04', 'realtime_end': '9999-12-31'}


def get(path, **params):
    q = urllib.parse.urlencode({**params, 'api_key': KEY, 'file_type': 'json'})
    for wait in (1, 5, 20, 60):
        try:
            with urllib.request.urlopen(f'https://api.stlouisfed.org/fred/{path}?{q}', timeout=60, context=CTX) as r:
                time.sleep(0.7)
                return json.load(r)
        except Exception as e:  # message without the URL, it carries the key
            print(f'  {path}: {type(e).__name__} {getattr(e, "code", "")}, neuer Versuch in {wait} s', flush=True)
            time.sleep(wait)
    raise SystemExit(f'{path} gescheitert')


def paged(path, field, **params):
    out, off = [], 0
    while True:
        d = get(path, limit=10000 if field == 'observations' else 1000, offset=off, **params)
        out += d[field]; off += len(d[field])
        if not d[field] or off >= d.get('count', 0): return out


OUT.mkdir(parents=True, exist_ok=True)
for sid, (name, crit) in SERIES.items():
    f = OUT / f'{sid}.json'
    if f.exists(): continue
    rel = get('series/release', series_id=sid)['releases'][0]
    dates = [x['date'] for x in paged('release/dates', 'release_dates', release_id=rel['id'], include_release_dates_with_no_data='true', sort_order='asc', **ALL)]
    # FRED allows at most 2000 vintages per request: ask in slices of vintage dates, keep each period's first value
    vint = paged('series/vintagedates', 'vintage_dates', series_id=sid, **ALL)
    first = {}
    for k in range(0, len(vint), 1900):
        end = vint[k + 1899] if k + 1899 < len(vint) else '9999-12-31'
        for o in paged('series/observations', 'observations', series_id=sid, output_type=4, realtime_start=vint[k], realtime_end=end):
            if o['value'] != '.' and (o['date'] not in first or o['realtime_start'] < first[o['date']]['known']):
                first[o['date']] = {'period': o['date'], 'known': o['realtime_start'], 'value': o['value']}
    rows = sorted(first.values(), key=lambda r: r['period'])
    f.write_text(json.dumps({'series': sid, 'name': name, 'criticality': crit, 'release': {'id': rel['id'], 'name': rel['name']},
                             'release_dates': dates, 'vintage_start': vint[0], 'initial': rows}, ensure_ascii=False))
    print(f'{sid}: {len(dates)} Termine, {len(rows)} Erstwerte ({rows[0]["known"] if rows else "-"} bis {rows[-1]["known"] if rows else "-"})', flush=True)
print('ALLES FERTIG')
