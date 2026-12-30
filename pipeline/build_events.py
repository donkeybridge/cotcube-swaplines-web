#!/usr/bin/env python3
"""events.json für Chart und UAT aus den geladenen Rohdaten (~/swapdata/events), Format siehe chart/events.mjs.

  build_events.py ZIEL/events.json

Grundsatz: nur, was am Tag selbst bekannt war. Konjunktur: Werte aus dem Datenstand des Meldetags (vint). WASDE: aus dem
Bericht selbst. Fed: geplante Sitzungen; Zinsschritte dazwischen gelten als überraschend. EIA: heutige Werte (die API führt
keine alten Stände), Tag aus dem üblichen Wochentag und den US-Feiertagen.
"""
import bisect, collections, datetime as dt, functools, glob, gzip, json, os, re, sys

B = os.path.expanduser('~/swapdata/events/')
AB = '2000-01-01'
load = lambda p: json.load(open(B + p))
D = dt.date.fromisoformat
UNSCHEDULED, ESTIMATED, QUIET = 1, 2, 4  # QUIET: nie angekündigt, aber ohne den Zusatz „überraschend“

FIN = 'A6 B6 D6 DX E6 J6 M6 N6 S6 T6 ES EW NQ QR YM VI TN ZF ZN ZT GC SI HG PL PA'.split()
OIL, GAS = 'CL HO RB'.split(), ['NG']
GRAIN, SOFT, MEAT = 'ZC ZS ZW KE ZL ZM'.split(), 'CT SB KC CC OJ'.split(), 'HE LE GF'.split()
def levels(*groups): return {m: n for ms, n in groups for m in ms}
BIG = levels((FIN + OIL, 3), (GAS + GRAIN + SOFT + MEAT, 2))
MID = levels((FIN + OIL, 2), (GAS + GRAIN + SOFT + MEAT, 1))
LOW = levels((FIN + OIL, 1))
F = lambda l, u='', d=0, s=0, m=None, p=None: {'l': l, **({'p': p} if p else {}), **({'u': u} if u else {}), 'd': d, **({'s': 1} if s else {}), **({'m': m} if m else {})}
WASDE_NOTE, EIA_NOTE = 'US-Endbestände', 'Lager, Veränderung zur Vorwoche; heutiger, evtl. korrigierter Stand'
NASS_NOTE = 'heutiger, evtl. korrigierter Stand'
CROPS = [('Mais', ['ZC']), ('Sojabohnen', ['ZS', 'ZM', 'ZL']), ('Winterweizen', ['ZW', 'KE']), ('Sommerweizen', ['ZW']), ('Baumwolle', ['CT'])]
acres = lambda p: [F('Mais', 'Mio Acres', 1, m=['ZC'], p=p), F('Weizen', 'Mio Acres', 1, m=['ZW', 'KE'], p=p), F('Sojabohnen', 'Mio Acres', 1, m=['ZS', 'ZM', 'ZL'], p=p), F('Baumwolle', 'Mio Acres', 1, m=['CT'], p=p)]
STORM_NOTE = 'amtliche Prognose des US-Hurrikanzentrums von diesem Tag; ab 119 km/h Hurrikan, ab 178 km/h schwer'
STORM = [F('Erwarteter Wind dort', 'km/h'), F('Eintreffen in', 'Stunden')]
TYPES = {
    'jobs': {'name': 'US-Arbeitsmarktbericht', 'short': 'Jobs', 'levels': BIG, 'fields': [F('Neue Stellen', 'Tsd', 0, 1), F('Arbeitslosenquote', '%', 1)]},
    'cpi': {'name': 'US-Inflation (CPI)', 'short': 'CPI', 'levels': BIG, 'fields': [F('Zum Vorjahr', '%', 1), F('Kern zum Vorjahr', '%', 1)]},
    'fed': {'name': 'Fed-Zinsentscheid', 'short': 'Fed', 'levels': BIG, 'fields': [F('Leitzins (Obergrenze)', '%', 2)]},
    'gdp': {'name': 'US-BIP, erste Schätzung', 'short': 'BIP', 'levels': MID, 'fields': [F('Aufs Jahr gerechnet', '%', 1, 1)]},
    'ppi': {'name': 'US-Erzeugerpreise', 'short': 'PPI', 'levels': MID, 'fields': [F('Zum Vormonat', '%', 1, 1)]},
    'retail': {'name': 'US-Einzelhandel', 'short': 'Retail', 'levels': MID, 'fields': [F('Zum Vormonat', '%', 1, 1)]},
    'pce': {'name': 'US-PCE-Preise', 'short': 'PCE', 'levels': MID, 'fields': [F('Zum Vorjahr', '%', 1)]},
    'indpro': {'name': 'US-Industrieproduktion', 'short': 'Ind', 'levels': MID, 'fields': [F('Zum Vormonat', '%', 1, 1)]},
    'claims': {'name': 'US-Erstanträge Arbeitslosenhilfe', 'short': 'Claims', 'levels': LOW, 'fields': [F('Anträge', 'Tsd')]},
    'mich': {'name': 'Verbraucherstimmung Michigan', 'short': 'Mich', 'levels': LOW, 'fields': [F('Index', '', 1)]},
    'houst': {'name': 'US-Baubeginne', 'short': 'Bau', 'levels': LOW, 'fields': [F('Aufs Jahr gerechnet', 'Tsd')]},
    'durable': {'name': 'US-Auftragseingang langlebige Güter', 'short': 'Güter', 'levels': LOW, 'fields': [F('Zum Vormonat', '%', 1, 1)]},
    'wasde': {'name': 'WASDE (USDA-Monatsbericht)', 'short': 'WASDE', 'levels': levels((GRAIN + ['CT', 'SB'], 3), (MEAT, 2)), 'note': WASDE_NOTE, 'fields': [
        F('Mais', 'Mio bu', m=['ZC']), F('Weizen', 'Mio bu', m=['ZW', 'KE']), F('Sojabohnen', 'Mio bu', m=['ZS', 'ZM', 'ZL']),
        F('Sojaöl', 'Mio lb', m=['ZL']), F('Sojaschrot', 'Tsd t (short)', m=['ZM']), F('Baumwolle', 'Mio Ballen', 1, m=['CT']), F('Zucker', 'Tsd t (short)', m=['SB'])]},
    'eiaoil': {'name': 'EIA-Öllagerbestände', 'short': 'Öl', 'levels': levels((OIL, 3)), 'note': EIA_NOTE,
               'fields': [F('Rohöl', 'Mio Fass', 1, 1), F('Benzin', 'Mio Fass', 1, 1), F('Destillate', 'Mio Fass', 1, 1)]},
    'eiagas': {'name': 'EIA-Erdgasspeicher', 'short': 'Gas', 'levels': levels((GAS, 3)), 'note': EIA_NOTE, 'fields': [F('Speicher', 'Bcf', 0, 1)]},
    'stocks': {'name': 'USDA-Getreidebestände', 'short': 'Bestand', 'levels': levels((GRAIN, 3)), 'note': NASS_NOTE, 'fields': [
        F('Mais', 'Mio bu', m=['ZC'], p='Vorjahr'), F('Weizen', 'Mio bu', m=['ZW', 'KE'], p='Vorjahr'), F('Sojabohnen', 'Mio bu', m=['ZS', 'ZM', 'ZL'], p='Vorjahr')]},
    'plant': {'name': 'USDA-Anbaupläne', 'short': 'Pläne', 'levels': levels((GRAIN + ['CT'], 3)), 'note': 'geplante Anbaufläche USA', 'fields': acres('Vorjahr')},
    'acre': {'name': 'USDA-Anbauflächen', 'short': 'Fläche', 'levels': levels((GRAIN + ['CT'], 3)), 'note': 'Anbaufläche USA', 'fields': acres('geplant')},
    'yield': {'name': 'USDA-Ernteschätzung', 'short': 'Ernte', 'levels': levels((['ZC', 'ZS', 'ZM', 'ZL', 'CT'], 3)), 'note': 'geschätzter Ertrag je Acre', 'fields': [
        F('Mais', 'bu', 1, m=['ZC']), F('Sojabohnen', 'bu', 1, m=['ZS', 'ZM', 'ZL']), F('Baumwolle', 'lb', m=['CT'])]},
    'crop': {'name': 'USDA-Feldbericht (Crop Progress)', 'short': 'Feld', 'levels': levels((GRAIN + ['CT'], 2)), 'fields': [
        F(f'{n}: {t}', '%', m=ms, p='Vorwoche') for n, ms in CROPS for t in ('gut bis sehr gut', 'gesät', 'geerntet')]},
    'hogs': {'name': 'Hogs & Pigs (Schweinebestand)', 'short': 'Hogs', 'levels': levels((['HE'], 3), (['LE', 'GF'], 1)), 'note': NASS_NOTE, 'fields': [
        F('Alle Schweine', 'Mio', 1, p='Vorjahr'), F('Zuchttiere', 'Mio', 2, p='Vorjahr')]},
    'cattle': {'name': 'Cattle on Feed (Mastrinder)', 'short': 'Cattle', 'levels': levels((['LE', 'GF'], 3), (['HE'], 1)), 'note': NASS_NOTE, 'fields': [
        F('Im Mastbetrieb', 'Mio', 2, p='Vorjahr'), F('Eingestallt im Vormonat', 'Mio', 2, p='Vorjahr'), F('Verkauft im Vormonat', 'Mio', 2, p='Vorjahr')]},
    'hurrgulf': {'name': 'Hurrikan-Prognose für den Golf', 'short': 'Hurrikan', 'levels': levels((OIL + GAS, 3)), 'note': STORM_NOTE, 'fields': STORM},
    'hurrfla': {'name': 'Hurrikan-Prognose für Florida', 'short': 'Hurrikan', 'levels': levels((['OJ'], 3)), 'note': STORM_NOTE, 'fields': STORM},
}
events = []


def add(date, typ, values, flags=0):
    if date >= AB:
        events.append([date, typ, values if values and any(v for v in values) else None, flags])


# --- Konjunktur ---------------------------------------------------------------------------------------------------
class Vint:
    """Werte einer Reihe, wie sie an einem Tag galten"""
    def __init__(self, sid):
        self.by = collections.defaultdict(list)
        for p, a, z, v in load(f'vint/{sid}.json'):
            self.by[p].append((a, z, v))

    def at(self, period, day):
        return next((v for a, z, v in self.by.get(period, []) if a <= day <= z), None)

    def change(self, period, day, back, kind):
        y, m = int(period[:4]), int(period[5:7]) - back
        while m < 1:
            y, m = y - 1, m + 12
        now, old = self.at(period, day), self.at(f'{y}-{m:02d}-01', day)
        if now is None or old is None:
            return None
        return now - old if kind == 'abs' else ((now / old) ** (4 if kind == 'ann' else 1) - 1) * 100


def macro(typ, sid, *fields):
    """je Monat die Erstmeldung; davor (ohne Datenstände) nur die Termine. fields: Funktion(Monat, Tag)"""
    d, prev = load(f'alfred/{sid}.json'), None
    start = d['vintage_start']
    if typ != 'claims':       # vor den Datenständen: nur Termine
        for day in d['release_dates']:
            if day < start:
                add(day, typ, None)
    first = {}
    for r in d['initial']:     # mehrere Monate am selben Tag (Nachholtermin): der jüngste zählt
        if r['known'] > start or typ == 'claims':
            first[r['known']] = r
    for day in sorted(first):
        r = first[day]
        now = [None if (v := f(r, day)) is None else round(v, 2) for f in fields]
        add(day, typ, [None if v is None else [v, prev[k] if prev else None] for k, v in enumerate(now)])
        prev = now


lin = lambda scale=1: lambda r, day: float(r['value']) / scale
def ch(sid, back, kind):
    v = Vint(sid)
    return lambda r, day: v.change(r['period'], day, back, kind)
un = {r['known']: float(r['value']) for r in load('alfred/UNRATE.json')['initial']}
macro('jobs', 'PAYEMS', ch('PAYEMS', 1, 'abs'), lambda r, day: un.get(day))
macro('cpi', 'CPIAUCSL', ch('CPIAUCNS', 12, 'pct'), ch('CPILFENS', 12, 'pct'))
macro('gdp', 'GDPC1', ch('GDPC1', 3, 'ann'))
macro('ppi', 'PPIFIS', ch('PPIFIS', 1, 'pct'))
macro('retail', 'RSAFS', ch('RSAFS', 1, 'pct'))
macro('pce', 'PCEPI', ch('PCEPI', 12, 'pct'))
macro('indpro', 'INDPRO', ch('INDPRO', 1, 'pct'))
macro('durable', 'DGORDER', ch('DGORDER', 1, 'pct'))
macro('claims', 'ICSA', lin(1000)); macro('mich', 'UMCSENT', lin()); macro('houst', 'HOUST', lin())

# --- Fed ----------------------------------------------------------------------------------------------------------
t = load('fed/target.json')
rate = {d: v for d, v in t['DFEDTAR']} | {d: v for d, v in t['DFEDTARU']}
days = sorted(rate)
at = lambda day: rate[days[max(0, bisect.bisect_right(days, day) - 1)]]
plus = lambda day, n: (D(day) + dt.timedelta(n)).isoformat()
meet = [m for m in load('fed/meetings.json') if m <= days[-1]]
steps = [d for a, d in zip(days, days[1:]) if rate[a] != rate[d] and d != '2008-12-16']
covered = {x for m in meet for x in (m, plus(m, 1))}
for m in meet:
    before, after = at(plus(m, -1)), at(plus(m, 1))
    add(m, 'fed', [[after, before]])
for s in steps:   # ab 2008-12-17 gilt der neue Satz erst am Tag nach dem Beschluss
    if s not in covered:
        add(plus(s, -1) if s > '2008-12-16' else s, 'fed', [[rate[s], at(plus(s, -1))]], UNSCHEDULED)


# --- EIA ----------------------------------------------------------------------------------------------------------
def holidays(y):
    nth = lambda m, wd, n: dt.date(y, m, 1) + dt.timedelta((wd - dt.date(y, m, 1).weekday()) % 7 + 7 * (n - 1))
    last = dt.date(y, 5, 31) - dt.timedelta(dt.date(y, 5, 31).weekday())
    fix = [dt.date(y, 1, 1), dt.date(y, 7, 4), dt.date(y, 11, 11), dt.date(y, 12, 25)] + ([dt.date(y, 6, 19)] if y > 2020 else [])
    fix = [d - dt.timedelta(1) if d.weekday() == 5 else d + dt.timedelta(1) if d.weekday() == 6 else d for d in fix]
    return {*fix, nth(1, 0, 3), nth(2, 0, 3), last, nth(9, 0, 1), nth(10, 0, 2), nth(11, 3, 4)}
HOL = set().union(*(holidays(y) for y in range(1999, dt.date.today().year + 2)))
# veröffentlichte Ausnahmen beim Gas (ir.eia.gov/ngs/schedule.html), nach Ende der Berichtswoche
GAS_DAYS = {'2024-12-27': '2025-01-03', '2025-01-03': '2025-01-08', '2025-06-13': '2025-06-18', '2025-11-07': '2025-11-14', '2025-11-21': '2025-11-26',
            '2025-12-19': '2025-12-29', '2025-12-26': '2025-12-31', '2026-11-06': '2026-11-13', '2026-11-20': '2026-11-25', '2026-12-18': '2026-12-23'}


def gas_day(week):
    if week in GAS_DAYS:
        return GAS_DAYS[week], 0
    th = D(week) + dt.timedelta(6)
    if th not in HOL:
        return th.isoformat(), 0
    if th.month == 11 and th.day >= 22:      # Thanksgiving: Mittwoch
        return (th - dt.timedelta(1)).isoformat(), 0
    return (th + dt.timedelta(1)).isoformat(), ESTIMATED     # sonst lieber einen Tag zu spät als zu früh


def oil_day(week):
    mo = D(week) + dt.timedelta(3)
    if mo + dt.timedelta(2) in HOL:
        return (mo + dt.timedelta(4)).isoformat(), ESTIMATED
    if mo in HOL or mo + dt.timedelta(1) in HOL:
        return (mo + dt.timedelta(3)).isoformat(), 0
    return (mo + dt.timedelta(2)).isoformat(), 0


def weekly(typ, names, day, scale, digits):
    s = [dict(load(f'eia/{n}.json')) for n in names]
    prev = None
    for w in sorted(s[0]):
        b = plus(w, -7)
        now = [round((x[w] - x[b]) / scale, digits) if w in x and b in x else None for x in s]
        d, fl = day(w)
        add(d, typ, [None if v is None else [v, prev[k] if prev else None] for k, v in enumerate(now)], fl)
        prev = now
weekly('eiaoil', ['crude', 'gasoline', 'distillate'], oil_day, 1000, 1)
weekly('eiagas', ['gas'], gas_day, 1, 0)


# --- WASDE --------------------------------------------------------------------------------------------------------
TABLES = [(r'U\.? ?S\.? Feed Grain and Corn Supply and Use', r'^\s*CORN\b'), (r'U\.? ?S\.? Wheat Supply and Use', None),
          (r'U\.? ?S\.? Soybeans and Products Supply and Use', r'^\s*SOYBEANS\b'), (r'U\.? ?S\.? Soybeans and Products Supply and Use', r'^\s*SOYBEAN OIL\b'),
          (r'U\.? ?S\.? Soybeans and Products Supply and Use', r'^\s*SOYBEAN MEAL\b'), (r'U\.? ?S\.? Cotton Supply and Use', None), (r'U\.? ?S\.? Sugar Supply and Use', None)]


def ending(lines, title, part, may):
    """[aktueller Wert, Wert im Vormonat] der US-Endbestände für das jüngste Erntejahr"""
    i = next((k for k, l in enumerate(lines) if re.search(r'^\s*' + title, l, re.I) and '....' not in l), None)  # nicht das Inhaltsverzeichnis
    if i is None:
        return None
    top = i
    if part:
        i = next((k for k in range(i, min(i + 90, len(lines))) if re.search(part, lines[k], re.I)), None)
        if i is None:
            return None
    # im Mai kommt ein neues Erntejahr dazu: dann gehört die vorletzte Spalte zum alten Jahr, also kein Vorwert
    years = next((y for l in lines[top:top + 8] if len(y := re.findall(r'(\d{4}/\d{2})', l)) >= 2), [])
    same = not may and (len(years) < 4 or years[-1] == years[-2])
    for l in lines[i:i + 60]:
        m = re.match(r'\s*(?:Total )?Ending Stocks(?:,? Total)?(.*)', l, re.I)
        if m:
            v = re.findall(r'NA|\d[\d,]*\.?\d*|\.\d+', re.sub(r'\b\d+/', ' ', m[1]))
            if len(v) < 3:
                continue
            n = [None if x == 'NA' else float(x.replace(',', '')) for x in v]
            return [n[-1], n[-2] if same else None] if n[-1] is not None else None
    return None


missing, skipped, last = [], [], None
for day in sorted({k[:10] for k in load('usda/wasde/index.json')}):
    if day < AB:
        continue
    best = None
    for f in sorted(glob.glob(f'{B}usda/wasde/{day}_*.txt') + glob.glob(f'{B}usda/wasde_pdftext/{day}_*.txt')):
        lines = open(f, encoding='latin-1').read().splitlines()
        v = [ending(lines, *t, day[5:7] == '05') for t in TABLES]
        if best is None or sum(x is not None for x in v) > sum(x is not None for x in best):
            best = v
    # im Archiv liegen auch Mitteilungen ohne Tabellen und unveränderte Neuausgaben wenige Tage später: keine Termine
    if not best or not any(best) or (last and best == last[1] and (D(day) - D(last[0])).days < 7):
        skipped.append(day)
        continue
    if None in best:
        missing.append((day, [k for k, x in enumerate(best) if x is None]))
    # zweiter Bericht im selben Monat = außerplanmäßige Korrektur (28.10.2008)
    add(day, 'wasde', best, UNSCHEDULED if last and last[0][:7] == day[:7] else 0)
    last = (day, best)


# --- übrige USDA-Berichte -----------------------------------------------------------------------------------------
# Tage aus dem Archiv (ESMIS), Zahlen aus NASS Quick Stats. Je Stichtag zählt genau ein Bericht; Korrekturen und
# Mitteilungen dazwischen fallen weg.
MON = 'JAN FEB MAR APR MAY JUN JUL AUG SEP OCT NOV DEC'.split()
FED = 'CAPACITY: (1,000 OR MORE HEAD)'
nass = {}   # (Reihe, Jahr, Zeitraum oder Wochenende) -> Wert, USA gesamt
for f in sorted(glob.glob(f'{B}usda/nass/*_20*.json.gz')):
    rows = json.load(gzip.open(f))
    for x in rows if isinstance(rows, list) else rows['data']:
        if x['agg_level_desc'] != 'NATIONAL' or not (x['domain_desc'] == 'TOTAL' or x['domaincat_desc'] == FED):
            continue
        name = x['short_desc'] + (' 1000+' if x['domaincat_desc'] == FED else '')
        v = x['Value'].replace(',', '').strip()
        if re.fullmatch(r'\d+(\.\d+)?', v):
            nass[name, int(x['year']), x['week_ending'] or x['reference_period_desc']] = float(v)
NOTICE = 'Reschedule|issues_new|Special_Report|_Loss|Ambulatory|Track_Records|marketing_contracts'   # keine Berichte, nach Dateiname
reports = functools.cache(lambda b: sorted({k[:10] for k, f in load(f'usda/{b}/index.json').items() if not all(re.search(NOTICE, x) for x in f)}))


def pair(name, year, period, scale=1, digits=0):
    v, b = nass.get((name, year, period)), nass.get((name, year - 1, period))
    return None if v is None else [round(v / scale, digits), None if b is None else round(b / scale, digits)]


def release(days, ref, lo, hi, pick=0):
    """Tag des Berichts zum Stichtag ref: erster (oder letzter) zwischen ref + lo und ref + hi Tagen"""
    c = [d for d in days if plus(ref, lo) <= d <= plus(ref, hi)]
    return c[pick] if c else None


gaps = []
for y in range(1999, dt.date.today().year + 1):
    for mo in (3, 6, 9, 12):
        ref, first = f'{y}-{mo:02}-01', 'FIRST OF ' + MON[mo - 1]
        # Bestände: Dezember erscheint im Januar (2019 nach dem Shutdown erst am 8. Februar)
        if d := release(reports('grain-stocks'), ref, 25, 72):
            add(d, 'stocks', [pair(n + ' - STOCKS, MEASURED IN BU', y, first, 1e6) for n in ('CORN, GRAIN', 'WHEAT', 'SOYBEANS')])
        elif '2000' <= ref[:4] and ref < '2026-12':
            gaps.append(('stocks', ref))
        if d := release(reports('hogs-and-pigs'), ref, 18, 33, -1):
            add(d, 'hogs', [pair('HOGS - INVENTORY', y, first, 1e6, 1), pair('HOGS, BREEDING - INVENTORY', y, first, 1e6, 2)])
        elif '2000-02' <= ref:
            gaps.append(('hogs', ref))
    for mo in range(1, 13):
        ref, py, pm = f'{y}-{mo:02}-01', y - (mo == 1), MON[mo - 2]
        late = {'2019-01-01': '2019-02-22', '2019-02-01': '2019-03-08', '2013-10-01': '2013-10-31'}  # Shutdown
        if d := late.get(ref) or release(reports('cattle-feed'), ref, 12, 30):
            add(d, 'cattle', [pair('CATTLE, ON FEED - INVENTORY 1000+', y, 'FIRST OF ' + MON[mo - 1], 1e6, 2),
                              pair('CATTLE, ON FEED - PLACEMENTS, MEASURED IN HEAD 1000+', py, pm, 1e6, 2), pair('CATTLE, ON FEED - SALES FOR SLAUGHTER, MEASURED IN HEAD 1000+', py, pm, 1e6, 2)])
        elif y >= 2000:
            gaps.append(('cattle', ref))


# Anbauflächen wie veröffentlicht: Das USDA übernimmt sie in den nächsten WASDE (März-Pläne im Mai, Juni-Flächen im Juli);
# wo NASS die damaligen Werte führt (Pläne ab 2012, Flächen ab 2018), stimmen beide überein.
def planted(year, month):
    out = [None] * 4
    for f in glob.glob(f'{B}usda/wasde/{year}-{month}-*.txt') + glob.glob(f'{B}usda/wasde_pdftext/{year}-{month}-*.txt'):
        lines = open(f, encoding='latin-1').read().splitlines()
        for k, (title, part) in enumerate((TABLES[0], TABLES[1], TABLES[2], TABLES[5])):
            i = next((n for n, l in enumerate(lines) if re.search(r'^\s*' + title, l, re.I) and '....' not in l), None)
            if i is not None and part:
                i = next((n for n in range(i, i + 90) if re.search(part, lines[n], re.I)), None)
            v = re.findall(r'\d+\.\d+', next((l for l in lines[i:i + 40] if re.search('Planted', l)), '')) if i is not None else []
            if len(v) >= 3:
                out[k] = [round(float(v[-1]), 1), round(float(v[-2]), 1)]
    return out


NAMES4 = ['CORN', 'WHEAT', 'SOYBEANS', 'COTTON']
differ, plans = [], {}
for typ, box, month, per in (('plant', 'prospective-plantings', '05', 'MAR'), ('acre', 'acreage', '07', 'JUN')):
    for d in reports(box):
        v = planted(d[:4], month)
        if typ == 'plant':
            plans[d[:4]] = v
        else:   # Vergleich mit den Plänen vom März; der WASDE hat manchmal schon dazwischen angepasst (2019)
            v = [x and [x[0], plans[d[:4]][k][0]] for k, x in enumerate(v)]
        for k, n in enumerate(NAMES4):
            x = nass.get((n + ' - ACRES PLANTED', int(d[:4]), f'YEAR - {per} ACREAGE'))
            if v[k] and x and abs(v[k][0] - x / 1e6) > 0.051:
                differ.append((d, n, v[k][0], x / 1e6))
        if None in v:
            gaps.append((typ, d))
        add(d, typ, v)

for d in {k[:7]: k for k in reports('crop-production') if k[8:] <= '14'}.values():
    y, mo = int(d[:4]), int(d[5:7])
    if 8 <= mo <= 12:
        def est(name, m):
            return nass.get((name, y, f'YEAR - {MON[m - 1]} FORECAST'))
        v = []
        for name, digits in (('CORN, GRAIN - YIELD, MEASURED IN BU / ACRE', 1), ('SOYBEANS - YIELD, MEASURED IN BU / ACRE', 1), ('COTTON - YIELD, MEASURED IN LB / ACRE', 0)):
            now, prev = est(name, mo), next((x for m in range(mo - 1, 7, -1) if (x := est(name, m)) is not None), None)
            v.append(None if now is None else [round(now, digits), None if prev is None else round(prev, digits)])
        if any(v):
            add(d, 'yield', v)

COND = ' - CONDITION, MEASURED IN PCT '
SERIES = [('CORN', 'CORN', 'CORN, GRAIN'), ('SOYBEANS',) * 3, ('WHEAT, WINTER',) * 3, ('WHEAT, SPRING, (EXCL DURUM)',) * 3, ('COTTON, UPLAND',) * 3]
week = {}   # Wochenende -> Werte
for (name, y, w), v in nass.items():
    if len(w) == 10 and w[4] == '-':
        week.setdefault(w, {})[name] = v


def field(w):
    x, out = week.get(w, {}), []
    for c, p, h in SERIES:
        g, e = x.get(c + COND + 'GOOD'), x.get(c + COND + 'EXCELLENT')
        out += [None if g is None or e is None else g + e, x.get(p + ' - PROGRESS, MEASURED IN PCT PLANTED'), x.get(h + ' - PROGRESS, MEASURED IN PCT HARVESTED')]
    return out


prog, used = reports('crop-progress'), set()
def progress(d, w, flags=0):
    now, before = field(w), field(plus(w, -7))
    if any(x is not None for x in now):
        used.add(w)
        add(d, 'crop', [None if a is None else [a, b] for a, b in zip(now, before)], flags)
for d in prog:
    w = next((plus(d, -k) for k in range(1, 5) if plus(d, -k) in week and D(plus(d, -k)).weekday() == 6), None)
    if w and w not in used:
        progress(d, w)
# 2014 und 2015 fehlen im Archiv einige Wochen, die Zahlen gibt es: üblicher Montag, nach Feiertagen Dienstag
for w in sorted(week):
    if w not in used and w[:4] in ('2014', '2015') and D(w).weekday() == 6 and '03-28' < w[5:] < '12-02':
        progress(plus(w, 2 if D(w) + dt.timedelta(1) in HOL else 1), w, ESTIMATED)

# --- Hurrikane ----------------------------------------------------------------------------------------------------
# Nur die amtlichen Prognosen (OFCL) aus den A-Decks, so wie sie ausgegeben wurden, nicht die später bereinigte Zugbahn.
# Meldung, wenn erstmals Hurrikanstärke im Gebiet erwartet wird und wenn sich die erwartete Stärke (Stufe) ändert. Namen
# der Stürme stehen nicht dabei: Sie würden im UAT das Jahr verraten.
BOX = {'hurrgulf': (25.5, 31, -98, -86), 'hurrfla': (24.5, 30.5, -83.5, -79.5)}  # Süd, Nord, West, Ost
step = lambda kt: sum(kt >= x for x in (64, 83, 96, 113, 137))
storms = []
for f in sorted(glob.glob(f'{B}nhc/ofcl/aal*.txt')):  # nur die OFCL-Zeilen, siehe fetch_nhc.sh
    runs = collections.defaultdict(dict)
    for l in open(f, errors='replace'):
        c = [x.strip() for x in l.split(',')]
        if len(c) > 8 and c[4] == 'OFCL' and int(c[1]) < 50 and c[6][:-1].isdigit() and c[7][:-1].isdigit() and c[8].isdigit():
            pos = lambda x: int(x[:-1]) / 10 * (-1 if x[-1] in 'SW' else 1)
            runs[c[2]][int(c[5])] = (pos(c[6]), pos(c[7]), int(c[8]))
    for typ, (s, n, w, e) in BOX.items():
        day, last = {}, None
        for run in sorted(runs):
            # die Meldung kommt 3 Stunden nach dem Lauf; ab 21 Uhr UTC ist der Handelstag vorbei
            t = dt.datetime.strptime(run, '%Y%m%d%H') + dt.timedelta(hours=3)
            d = (t.date() + dt.timedelta(t.hour >= 21)).isoformat()
            path = sorted(runs[run].items())
            fine = []   # zwischen den Prognosepunkten stundenweise
            for (h0, p0), (h1, p1) in zip(path, path[1:]):
                fine += [(h, *(a + (b - a) * (h - h0) / (h1 - h0) for a, b in zip(p0, p1))) for h in range(h0, h1)]
            hit = [(h, kt) for h, la, lo, kt in fine + [(h, *p) for h, p in path[-1:]] if h <= 72 and s <= la <= n and w <= lo <= e and kt >= 63.5]
            day[d] = (max(kt for _, kt in hit), hit[0][0]) if hit else None
        for d in sorted(day):
            now = day[d]
            if now and (last is None or step(round(now[0])) != step(round(last[0]))):
                add(d, typ, [[round(now[0] * 1.852 / 5) * 5, last and round(last[0] * 1.852 / 5) * 5], [now[1], None]], QUIET)
                storms.append((d, typ, os.path.basename(f)[1:9], round(now[0]), now[1]))
            last = now or last

events.sort(key=lambda e: (e[0], e[1]))
json.dump({'types': TYPES, 'events': events}, open(sys.argv[1], 'w'), ensure_ascii=False, separators=(',', ':'))
per = collections.Counter((e[1], e[0][:4]) for e in events)
for typ in TYPES:
    print(f'{typ:8}', ' '.join(f'{per[typ, str(y)]:3}' for y in range(2000, dt.date.today().year + 1)), '| mit Wert', sum(1 for e in events if e[1] == typ and e[2]))
print('überraschend:', [e[0] for e in events if e[3] & UNSCHEDULED], '| WASDE unvollständig:', missing, '| ausgelassen:', skipped)
print('Lücken:', gaps, '| Fläche weicht ab:', differ)
print('Stürme:', len({x[2] for x in storms}), storms[-14:])
print(len(events), 'Termine,', os.path.getsize(sys.argv[1]) // 1024, 'KB')
