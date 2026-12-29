#!/usr/bin/env python3
"""events.json für Chart und UAT aus den geladenen Rohdaten (~/swapdata/events), Format siehe chart/events.mjs.

  build_events.py ZIEL/events.json

Grundsatz: nur, was am Tag selbst bekannt war. Konjunktur: Werte aus dem Datenstand des Meldetags (vint). WASDE: aus dem
Bericht selbst. Fed: geplante Sitzungen; Zinsschritte dazwischen gelten als überraschend. EIA: heutige Werte (die API führt
keine alten Stände), Tag aus dem üblichen Wochentag und den US-Feiertagen.
"""
import bisect, collections, datetime as dt, glob, json, os, re, sys

B = os.path.expanduser('~/swapdata/events/')
AB = '2000-01-01'
load = lambda p: json.load(open(B + p))
D = dt.date.fromisoformat
UNSCHEDULED, ESTIMATED = 1, 2

FIN = 'A6 B6 D6 DX E6 J6 M6 N6 S6 T6 ES EW NQ QR YM VI TN ZF ZN ZT GC SI HG PL PA'.split()
OIL, GAS = 'CL HO RB'.split(), ['NG']
GRAIN, SOFT, MEAT = 'ZC ZS ZW KE ZL ZM'.split(), 'CT SB KC CC OJ'.split(), 'HE LE GF'.split()
def levels(*groups): return {m: n for ms, n in groups for m in ms}
BIG = levels((FIN + OIL, 3), (GAS + GRAIN + SOFT + MEAT, 2))
MID = levels((FIN + OIL, 2), (GAS + GRAIN + SOFT + MEAT, 1))
LOW = levels((FIN + OIL, 1))
F = lambda l, u='', d=0, s=0, m=None: {'l': l, **({'u': u} if u else {}), 'd': d, **({'s': 1} if s else {}), **({'m': m} if m else {})}
WASDE_NOTE, EIA_NOTE = 'US-Endbestände', 'Lager, Veränderung zur Vorwoche; heutiger, evtl. korrigierter Stand'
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

events.sort(key=lambda e: (e[0], e[1]))
json.dump({'types': TYPES, 'events': events}, open(sys.argv[1], 'w'), ensure_ascii=False, separators=(',', ':'))
per = collections.Counter((e[1], e[0][:4]) for e in events)
for typ in TYPES:
    print(f'{typ:8}', ' '.join(f'{per[typ, str(y)]:3}' for y in range(2000, 2027)), '| mit Wert', sum(1 for e in events if e[1] == typ and e[2]))
print('überraschend:', [e[0] for e in events if e[3] & UNSCHEDULED], '| WASDE unvollständig:', missing, '| ausgelassen:', skipped)
print(len(events), 'Termine,', os.path.getsize(sys.argv[1]) // 1024, 'KB')
