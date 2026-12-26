# Tests für den Chart-Umbau

Die Suite hält das Verhalten des veröffentlichten Mehrmarkt-Charts fest, bevor er umgebaut wird
(fester Speicherrahmen, pro Toleranz entpackbares Format, Typed Arrays, Zeitindex, Web Worker,
Einstellungen im localStorage). Der Umbau (`chart/core.mjs`) muss dieselben Ergebnisse liefern.

## Aufruf

```sh
node --test 'chart/test/*.test.mjs'                 # gegen den bisherigen Chart (IMPL=legacy, Standard)
IMPL=core node --test 'chart/test/*.test.mjs'       # gegen den Umbau chart/core.mjs
FULL=1 node --test chart/test/07_full.test.mjs      # Volltest über alle 44 Märkte (~2 min)
node --expose-gc chart/test/bench.mjs               # Messung Zeit/Speicher (SYM=GC für Gold)
```

`FULL_DIR` zeigt auf die veröffentlichten Chart-Dateien (Standard: Scratchpad der Sitzung vom 25.12.2026).

## Adapter

Wie bei der Swapline-Suite (`spec/adapters`) laufen dieselben Tests gegen verschiedene Implementierungen:

- `adapters/legacy.mjs` zieht die reinen Funktionen unverändert aus `chart/legacy/index.html`
  (Kopie des Charts vor dem Umbau): Dekodieren, `snapshot`, `prepare`, Sichtbarkeitsfilter,
  Signalsuche mit injiziertem Zufall.
- `adapters/core.mjs` lädt `chart/core.mjs`, sobald es existiert. Fehlende Funktionen werden
  übersprungen (mit Grund in der Ausgabe). Geplante Schnittstelle:
  `decodeFile`, `decodeRows`, `encodeTolerances`/`decodeTolerance` (pro-Toleranz-Format), `snapshot`,
  `linesInView` (Zeitindex + vertikales Culling), `signalDays`/`pickSignal`, `createCache({ limit, load })`,
  `loadSettings(storage, defaults)`/`saveSettings(storage, settings)`.
  Zurückgegebene Linien brauchen die Felder `s`/`side`, `d`/`dir`, `t`, `m` (Schlüssel wie im Chart) sowie `e`, `b`, `p`.

## Was getestet wird

| Datei | Bereich |
|---|---|
| `01_format` | Datei-Dekodierung (base64 + gzip), Zeilen → Linien (Golden und Regel: Steigung = Ticks × Tick, Anker = Hoch/Tief am letzten Punkt), Round-trip des künftigen pro-Toleranz-Formats |
| `02_visible` | 50 Zufallsausschnitte je Datensatz = Golden und = Brute-Force-Filter; vertikales Culling darf nur Linien weglassen, die preislich ganz außerhalb liegen |
| `03_snapshot` | Stichtag: nur Berührungen ≤ D, ≥ 3 getrennte Punkte (Nachbartage zählen einmal), ≥ 8 Tage, Bruch am Stichtag bleibt, Anker neu; synthetische Grenzfälle |
| `04_signals` | Signalsuche: nur fallende Widerstände / steigende Unterstützungen, > 63 Tage, min_ratio, Nähe = halbe 20-Tage-Spanne, erster Tag in der Zone, nie am Bruchtag; Auswahl mit festem Zufall reproduzierbar |
| `05_cache` | LRU mit Obergrenze, Verdrängung, Neuladen, Treffer ohne Laden, gleichzeitige Anfragen, Fehler nicht cachen (Referenzmodell + core) |
| `06_settings` | localStorage-Einstellungen: Standardwerte ohne/bei kaputtem/gesperrtem Speicher, Teil-/Fehltypen, Speichern wirft nie (Referenzmodell + core) |
| `07_full` | alle veröffentlichten Dateien vollständig dekodierbar; mit core identisch zu legacy |
| `08_data` | Phase 1: Kontrakt-Tabelle vollständig; Anpassungsfaktor pro Rollabschnitt (angepasst / Faktor = echter Kontraktkurs ±1 Tick, Stichproben aus bardata), Faktor konstant je Abschnitt; Multiplikator = Tickwert / Tick; mit FULL=1 jede v2-Datei je Toleranz = alte Datei |

## Daten

- `fixtures/` – GC, NG, M6 (alle Kurse, Linien mit erster Berührung 2008–2013, einige Toleranzen) und ein
  synthetischer Markt `SYN` mit Grenzfällen. Erzeugt mit `make_fixtures.mjs`.
- `golden/` – Referenzergebnisse des bisherigen Charts, erzeugt mit `make_golden.mjs`.
  Nur bewusst neu erzeugen, etwa nach einer gewollten Regeländerung.
