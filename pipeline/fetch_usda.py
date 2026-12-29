#!/usr/bin/env python3
"""USDA-Daten vorsichtig und rückwärts holen: WASDE-Archiv und NASS Quick Stats.

  fetch_usda.py wasde ZIEL [--ab 2000] [--seiten N]   Bericht für Bericht, neuester zuerst
  fetch_usda.py archiv ZIEL [--ab 2000] [--berichte hogs-and-pigs,…]   weitere Berichte aus demselben Archiv; Name mit
                                          „:liste“ holt nur die Termine
  fetch_usda.py nass  ZIEL [--ab 2000] [--waren CORN,WHEAT] [--dekaden N]

Beide Seiten sperren Adressen ausserhalb der USA. Abgerufen wird deshalb per ssh mit curl
auf dem Rechner, der in ~/.config/cotcube/usda_via steht (benutzer@host). Der NASS-Schlüssel
(~/.config/cotcube/keys, Zeile NASS=) geht über die Standardeingabe, nie in eine Befehlszeile.

Vorhandene Dateien werden übersprungen: nach einem Abbruch einfach neu starten.
Bei 401, 403 oder 429 hört das Skript sofort auf, statt weiter anzuklopfen.
"""
import argparse, gzip, json, os, re, subprocess, sys, time
from urllib.parse import urlencode

CONF = os.path.expanduser('~/.config/cotcube/')
ESMIS = 'https://esmis.nal.usda.gov'
WASDE = 'world-agricultural-supply-and-demand-estimates'
BERICHTE = 'grain-stocks,prospective-plantings,acreage,hogs-and-pigs,cattle-feed,crop-progress:liste,crop-production'
NASS = 'https://quickstats.nass.usda.gov/api/'
WAREN = 'CORN,SOYBEANS,WHEAT,OATS,RICE,COTTON,CATTLE,HOGS,MILK'
PAUSE = {'wasde': 10, 'nass': 3}      # wasde: Crawl-delay aus robots.txt
last = 0.0


def say(*a):
    print(time.strftime('%H:%M:%S'), *a, flush=True)


def get(url, pause):
    """Ein Abruf über den US-Rechner; gibt die Bytes zurück."""
    global last
    via = open(CONF + 'usda_via').read().strip()
    cmd = ['ssh', '-p', '55022', '-i', os.path.expanduser('~/.ssh/o0_claude'), '-o', 'BatchMode=yes',
           '-o', 'VisualHostKey=no', '-o', 'ConnectTimeout=20', via,
           "curl -sS -m 240 --compressed -K - -w '%{stderr}HTTP=%{http_code}'"]
    for versuch in range(4):
        time.sleep(max(0, last + pause - time.time()))
        try:
            r = subprocess.run(cmd, input=f'url = "{url}"\n'.encode(), capture_output=True, timeout=300)
            m = re.search(rb'HTTP=(\d+)', r.stderr)
            code = int(m.group(1)) if m else 0
        except subprocess.TimeoutExpired:
            r, code = None, 0
        last = time.time()
        if code == 200 and r.returncode == 0:
            return r.stdout
        if code in (401, 403, 429):
            sys.exit(f'abgewiesen (HTTP {code}), höre auf')
        say(f'Fehler HTTP {code}, Versuch {versuch + 1}')
        if versuch < 3:
            time.sleep(30 * (versuch + 1))
    sys.exit('viermal kein Erfolg, höre auf')


def save(path, data):
    tmp = path + '.teil'
    with open(tmp, 'wb') as f:
        f.write(data)
    os.replace(tmp, path)


def releases(html):
    """[(Zeitpunkt, [Pfade])] aus einer Seite der Archivliste, nur die Tabelle."""
    out = []
    liste = html.partition('<tbody>')[2].partition('</tbody>')[0]   # weiter unten steht auf jeder Seite der neueste Bericht
    for row in re.findall(r'<tr>(.*?)</tr>', liste, re.S):
        t = re.search(r'views-field-release-date"><time datetime="([^"]+)"', row)
        files = re.findall(r'href="(/sites/default/release-files/[\w./-]+)"', row)
        if t and files:
            out.append((t.group(1), list(dict.fromkeys(files))))
    return out


def pick(files):
    """Textfassung; gibt es keine, das PDF."""
    best = [f for f in files if f.lower().endswith('.txt')]
    return best or [f for f in files if f.lower().endswith('.pdf')]


def archiv(ziel, seiten, ab, bericht=WASDE, dateien=True):
    os.makedirs(ziel, exist_ok=True)
    idx = os.path.join(ziel, 'index.json')
    index = json.load(open(idx)) if os.path.exists(idx) else {}
    seite = 0
    while seiten is None or seite < seiten:
        rel = releases(get(f'{ESMIS}/publication/{bericht}?page={seite}', PAUSE['wasde']).decode('utf8', 'replace'))
        ende = not rel or int(rel[-1][0][:4]) < ab
        rel = [x for x in rel if int(x[0][:4]) >= ab]
        if not rel:
            break
        neu = 0
        for zeit, files in rel:
            index[zeit] = files
            for f in pick(files) if dateien else []:
                p = os.path.join(ziel, zeit[:10] + '_' + os.path.basename(f))
                if not os.path.exists(p):
                    save(p, get(ESMIS + f, PAUSE['wasde']))
                    neu += 1
        save(idx, json.dumps(dict(sorted(index.items())), indent=1).encode())
        say(f'Seite {seite}: {rel[-1][0][:10]} bis {rel[0][0][:10]}, {neu} neue Dateien, {len(index)} Berichte')
        if ende:
            break
        seite += 1
    say(bericht, 'fertig,', len(index), 'Berichte')


def nass(ziel, waren, dekaden, ab):
    os.makedirs(ziel, exist_ok=True)
    key = next(z.split('=', 1)[1].strip() for z in open(CONF + 'keys') if z.startswith('NASS='))
    heute = time.gmtime().tm_year + 1     # Folgejahr: Aussaat Winterweizen, geplante Würfe

    def ask(was, ware, jahre=(), **q):
        # year__LE wird von der Schnittstelle ignoriert (geprüft 29.12.2026), deshalb die Jahre einzeln aufzählen
        q = [('key', key), ('source_desc', 'SURVEY'), ('agg_level_desc', 'NATIONAL'), ('commodity_desc', ware),
             *q.items(), *(('year', y) for y in jahre)]
        return json.loads(get(NASS + was + '/?' + urlencode(q), PAUSE['nass']))

    def hole(ware, von, bis):
        jahre = range(von, bis + 1)
        n = int(ask('get_counts', ware, jahre)['count'])
        if n > 45000 and bis > von:               # Grenze der Schnittstelle: 50.000 Zeilen
            mitte = (von + bis) // 2
            return hole(ware, mitte + 1, bis) + hole(ware, von, mitte)
        if not n:
            return 0
        rows = ask('api_GET', ware, jahre, format='JSON')['data']
        if len(rows) != n or not all(int(r['year']) in jahre for r in rows):
            sys.exit(f'{ware} {von}-{bis}: {len(rows)} Zeilen statt {n} oder falsche Jahre')
        save(os.path.join(ziel, f'{ware}_{von}-{bis}.json.gz'), gzip.compress(json.dumps(rows).encode()))
        say(f'{ware} {von}-{bis}: {n} Zeilen')
        return n

    for ware in waren.split(','):
        alle = int(ask('get_counts', ware, year__GE=ab)['count'])
        von, runde, summe = heute // 10 * 10, 0, 0
        while summe < alle and von + 9 >= ab and (dekaden is None or runde < dekaden):
            von, bis = max(von, ab), min(von + 9, heute)
            fertig = os.path.join(ziel, f'{ware}_{von}-{bis}.fertig')   # enthält die Zeilenzahl
            if bis < heute and os.path.exists(fertig):
                summe += int(open(fertig).read())
            else:
                n = hole(ware, von, bis)
                summe += n
                if bis < heute:
                    save(fertig, str(n).encode())
            von, runde = von // 10 * 10 - 10, runde + 1
        say(f'{ware}: {summe} von {alle} Zeilen', 'vollständig' if summe == alle else 'UNVOLLSTÄNDIG' if dekaden is None else '')


if __name__ == '__main__':
    p = argparse.ArgumentParser()
    p.add_argument('was', choices=['wasde', 'archiv', 'nass'])
    p.add_argument('ziel')
    p.add_argument('--ab', type=int, default=2000, help='frühestes Jahr')
    p.add_argument('--seiten', type=int)
    p.add_argument('--berichte', default=BERICHTE)
    p.add_argument('--waren', default=WAREN)
    p.add_argument('--dekaden', type=int)
    a = p.parse_args()
    if a.was == 'nass':
        nass(a.ziel, a.waren, a.dekaden, a.ab)
    elif a.was == 'wasde':
        archiv(a.ziel, a.seiten, a.ab)
    else:
        for b in a.berichte.split(','):
            name, _, art = b.partition(':')
            archiv(os.path.join(a.ziel, name), a.seiten, a.ab, name, art != 'liste')
