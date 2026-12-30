# Feature-Wünsche (geparkt)

Gesammelte Wünsche, die bewusst noch nicht umgesetzt werden. Neue Einträge oben, mit Datum.

## UAT

### Buchhaltung in R nach Van Tharp (Phase 7, 2026-12-29)
Entschieden: Einstieg nur mit Stop (sonst gesperrt). 1 R = (Einstieg − Stop) × Kontrakte × Multiplikator in echten $.
Positionsgröße: das Ticket rechnet die Kontraktzahl für 1 % Kontorisiko vor (Schritte 0,01), Abweichung erlaubt und
protokolliert. Trade = flach bis flach je Markt; Nachkauf gehört zum Trade, 1 R wächst mit; Roll beendet ihn nicht.
Kennzahlen: Erwartungswert, SQN (n bis 100), Trefferquote, ⌀ Gewinn/Verlust in R, größter Drawdown in R,
Verteilung der R-Vielfachen als Bild; Signale ohne Einstieg getrennt. Live-Kriterium: SQN ≥ 2,5 nach 100 Trades.

### Positionen bewusst rollen (2026-12-28, umgesetzt 2026-12-29)
Alarm ab 5 Kerzen vor Kontraktende, Knopf „Rollen“, nie automatisch; sonst letzte 3 Tage Stab für Stab, spätestens
letzter Schlusskurs. Nachgerechnet an 5.805 Kontraktwechseln (43 Märkte, long und short, in Tagesspannen): Stab für Stab
ist im Schnitt gleich gut wie der letzte Schlusskurs (+0,02 ± 0,05), die schlechtesten 5 % verbessern sich von −2,0 auf
−0,9, die besten 5 % sinken von 2,0 auf 1,8. Offen: Einstieg, der erst am letzten Tag des Kontrakts füllt, wird am
selben Abend geschlossen (Warnung im Ticket).

### Live: Spieldatum = echtes Datum (2026-12-28)
Erreicht ein Markt eines Kontos das Ende der Daten (Spieldatum = echtes Datum, Handel gegen Live-Daten), gibt es an
Samstagen, Sonn- und Feiertagen keine neuen Kurse. Abfangen:
- kein „Daten zu Ende“, sondern „wartet auf den nächsten Kurs“; die Kerze kommt nach, sobald der Abruf sie liefert
- US-Feiertage (CME geschlossen) sind im deutschen Kalender Handelstage: keine Kerze erwarten, kein Fehler
- der Tagesabschluss läuft um 0:05 (Agrarmärkte schon um 20:45): um 22:30 ist der Tageskurs noch nicht da,
  ein Live-Markt läuft sonst dauerhaft einen Tag hinterher (Zeitpunkt der Kerze oder des Abrufs anpassen)
- Datum verbergen entfällt in diesem Fall

### Termine für Marktdaten je Kontrakt ankündigen und verkünden (2026-12-27)
Statt eines historischen Wochentags: Der Spielleiter kündigt für jeden Kontrakt einer Sitzung die anstehenden
Veröffentlichungen an („in 2 Handelstagen: EIA-Lagerdaten“) und meldet nach der Veröffentlichung das Ergebnis
(Zahl, Erwartung, Vorwert), ohne das historische Datum zu verraten. Angabe immer in Handelstagen relativ zu heute.
Den historischen Wochentag selbst anzuzeigen wurde verworfen.

Kritikalität je Veröffentlichung: 1 = niedrig, 2 = mittel, 3 = hoch. Stufe 2 und 3 erscheinen als Kalender, der
jeweils zum Tag veröffentlicht wird (Vorschau auf die nächsten Handelstage, Ergebnis nach der Veröffentlichung).
Claude führt den Kalender (Auswahl, Einstufung, Werte), damit der User das eigentliche Datum nie sieht; die Seite
zeigt nur „heute“, „morgen“, „in N Handelstagen“.
Einstufung (Vorschlag, mit dem User abzustimmen): 3 z. B. FOMC, Arbeitsmarktbericht, CPI, WASDE (Getreide, Softs),
EIA-Öl (CL, HO, RB), EIA-Erdgasspeicher (NG), Hogs & Pigs (HE), Cattle on Feed (LE, GF), Notenbankentscheid der
jeweiligen Währung; 2 z. B. BIP, PPI, Einzelhandel, ISM, Erstanträge, Crop Progress, Grain Stocks, API, COT.

Fehlt noch: ein historischer Veröffentlichungskalender mit Datum, Uhrzeit und Werten (so wie damals bekannt), je Markt:
- alle: COT (freitags, Stand Dienstag; liegt als cot_net.json schon vor), FOMC, Arbeitsmarktbericht, CPI
- Energie (CL, HO, RB, NG): EIA-Ölbestände (mittwochs), EIA-Erdgasspeicher (donnerstags), API, OPEC-Treffen
- Getreide/Ölsaaten (ZC, ZS, ZW, KE, ZL, ZM): WASDE, Crop Progress, Grain Stocks, Prospective Plantings, Acreage
- Vieh (HE, LE, GF): Hogs & Pigs, Cattle on Feed
- Softs (CC, KC, SB, CT, OJ): WASDE (Baumwolle, Zucker), ICO/ICCO, Mahlzahlen
- Metalle (GC, SI, HG, PL, PA): Fed, CPI, Arbeitsmarkt, China-Daten
- Währungen/Zinsen/Indizes: Notenbanksitzungen, BIP, CPI, Arbeitsmarkt, Anleiheauktionen
Quellen prüfen: ALFRED (FRED mit Datenständen zum Veröffentlichungstag), USDA-Archive (NASS, WASDE), EIA-API.
Entschieden (2026-12-27): Für das UAT werden die Marktdaten für alle Märkte einmal gezogen und mit Datum
vorgehalten (Termine und Werte). Für den Live-Betrieb wird das anders gebaut.
Gehört zum Berater (Phase 8); die Ankündigung im Spielleiter-Banner kann früher kommen.
Stand 2026-12-29: geholt sind Hurrikane (NHC, pipeline/fetch_nhc.sh) und 13 US-Konjunkturreihen mit Terminen und
Erstwerten (ALFRED, pipeline/fetch_alfred.py; Erstwerte erst ab vintage_start echt). Gesperrt (403, vermutlich nur
aus den USA erreichbar, auch im Browser des Users): EIA (Seite und API), NASS, ESMIS/WASDE. FRED führt die
EIA-Wochenbestände nicht. Offen: FOMC-Termine aus dem Fed-Kalender; Termine von EIA/USDA aus Jahreskalendern
rekonstruieren; Werte von EIA/USDA brauchen einen anderen Weg.
Nachtrag (2026-12-29): Die EIA-API ist von hier erreichbar, der frühere 403 kam von unkodierten eckigen Klammern in der
Abfrage. NASS und ESMIS/WASDE gehen nur aus den USA, dafür steht ein Rechner in New Jersey (`~/.config/cotcube/usda_via`).
Geladen wird mit `pipeline/fetch_usda.py` **ab 2000**, passend zu den Kursen.

**Umgesetzt (2026-12-29), erster Teil:** `chart/events.mjs` für Chart und UAT, Daten `events.json` aus `pipeline/fetch_termine.py`
und `pipeline/build_events.py`. Drin: Arbeitsmarkt, CPI, Fed, BIP, PPI, Einzelhandel, PCE, Industrieproduktion, Erstanträge,
Michigan, Baubeginne, langlebige Güter, WASDE (US-Endbestände), EIA Öl und Gas. Chart: Marken an der Zeitachse, Werte im
Infokasten. UAT: Banner „morgen / in N Handelstagen“, Ergebnis mit der Kerze, Hinweis im Ticket bei Stufe 3 (sperrt nicht).
Überraschende Zinsschritte (7 seit 2000) werden nicht angekündigt. Bewusst ohne Farbe: Erwartungen der Analysten fehlen.
**Zweiter Teil (2026-12-29):** WASDE ab 2000; Getreidebestände, Anbaupläne, Anbauflächen, Ernteschätzung (Stufe 3), Crop
Progress (Stufe 2), Hogs & Pigs, Cattle on Feed (Stufe 3 für HE bzw. LE/GF). Tage aus dem ESMIS-Archiv. Wie damals
veröffentlicht: WASDE, Pläne, Flächen, Ernteschätzung; heutiger Stand (NASS): Bestände, Hogs, Cattle (Abweichung Hogs seit 2018
höchstens gut 3 %). Hurrikane: amtliche NHC-Prognosen bis 72 Stunden für Golf (CL HO RB NG) und Florida (OJ), Meldung bei
erstmals erwarteter Hurrikanstärke und bei Wechsel der Stufe, nie angekündigt, ohne Namen (verrieten das Jahr).
Offen: Berichtstexte für Bestände, Hogs und Cattle als damalige Werte (braucht den US-Rechner), Erstanträge vor 2009, Gasspeicher vor 2010, Termine nach dem letzten Kurs (für live), andere Notenbanken.

### USDA-Daten vor 2000 (2026-12-29)

NASS reicht je nach Ware bis in die 1860er zurück, das WASDE-Archiv bis September 1973 (alte Berichte nur als PDF).
Zurückgestellt vom User: für Chart und UAT genügt der Zeitraum ab 2000. Nachholen mit `fetch_usda.py … --ab 1860`
bzw. `--ab 1973`; Mais und Sojabohnen sind schon vollständig geladen.

### Unvorhergesehene Ereignisse: Hurrikane und Co. (2026-12-29)
Neben den Terminen auch ungeplante Ereignisse als Handelsereignisse vorhalten (Datum, wie damals bekannt), im Spiel
melden und als Signal/Filter auswerten wie COT.
- Hurrikane: NOAA HURDAT2 (Zugbahnen ab 1851, aber nachträglich bereinigt) und NHC-Advisory-Archiv (Meldungen und
  Prognosen wie damals veröffentlicht, ab ca. 1998). Märkte: NG, CL, HO, RB (Golf: Förderung, Raffinerien),
  OJ (Florida), CT, SB, Getreide-Export über Golfhäfen.
- weitere: Frost (KC Brasilien, OJ Florida), Dürre, OPEC-Überraschungen, Kriege, Streiks, Pandemie.
Achtung Vorgriff: für das Spiel nur, was am Spieltag bekannt war (Advisories statt Best Track).

### Durchspielen im Chart, mehrere Strategien nebeneinander (2026-12-29)
Wunsch des Users, Bild: eine Subshell. Vom eingestellten Tag im Chart aus einen Trade Kerze für Kerze durchspielen, mit
Ordereingabe und Stop in verschiedenen Modi; danach zurück an dieselbe Stelle. Nichts wird gespeichert, zählt nicht für live.
Mehrere Strategien zugleich in eigenen Fenstern; Favoriten auf Knopfdruck starten („4 Favoriten long“).
Entscheidung: „4 Favoriten“ gibt es in beiden Bedeutungen, umschaltbar: alle Strategien (inzwischen sechs) auf demselben Markt und Tag, oder
eine Strategie auf den ersten vier Lieblingsmärkten am selben Tag.
Long oder short wird erst im Fenster umgeschaltet; beide Seiten laufen immer mit (2 × 6).
Umgesetzt (`chart/play.mjs`, `uat/core/play.mjs`): sechs Einstiege, sechs Stops (auch hinter Punkt 3 eines 1-2-3), Ziel in R; Eingriff von Hand (Stop setzen,
schließen). Offen: freie Ordereingabe im Fenster, Teilverkäufe.

### Margin-UAT: Konto statt Einzelmarkt (2026-12-27, umgesetzt)
Eine Sitzung mit nur einem Markt ist praktisch ein Einzeltrade, ein Gefühl für Margin entsteht so nicht.
Vorschlag:
- Sitzung = Konto mit **einem** verdeckten Stichtag für alle Märkte (Gleichlauf und Krisen zwischen Märkten bleiben echt)
- Markt wird erst beim Trade gewählt; pro Markt eine Netto-Position, beliebig viele Märkte gleichzeitig
- ein Topf Kapital, Margin aller Positionen zusammengerechnet (gebunden / frei)
- Startbildschirm = Liste der Konten (Startkapital, aktueller Stand); mehrere Konten mit verschiedenen Stichtagen bleiben möglich
- das Feld „Markt“ beim Start der Sitzung passt dann nicht mehr

Folgen: `session.start` ohne Markt, Kontostand mit Positionen je Markt, `day.settle` trägt die Kerzen aller Märkte mit
offenen Orders oder Positionen.

### Fill-Logik („Heißlaufproblematik“)
Ausführung genauer ausarbeiten: bisher grundsätzlich zum gesetzten Stop, wenige Ticks Abweichung in Ordnung.
Offen: Gaps, Limit-Tage, schnelle Märkte, Teilausführungen.

### VI im UAT?
Der rückwärts bereinigte VIX hat Faktoren bis 3.920 und ist als Kurs kaum brauchbar. Offen, ob VI im UAT angeboten wird.

## Märkte und Übersichten

### Frühstück (2026-12-29, umgesetzt)
Morgenübersicht aller Märkte, `#fruehstueck` im Chart (`chart/breakfast.mjs`, `chart/fruehstueck.mjs`, gebaut von `pipeline/breakfast.mjs`):
gerade gebrochen / an der Linie (≤ 1 Tagesspanne) / in Reichweite (≤ 2) / Rest. Je Markt Bild, Linienpreis für morgen, Trend, COT, Hurrikan,
Figur an der Linie, Risiko in $ bei Stop 2 ATR. Offen: kommende Termine, Erwähnung offener UAT-Positionen, Mail am Morgen.

### Viertelstundenkurse (2026-12-29)
Alt: `/var/cotcube/bardata/quarters`, bis Frühjahr 2021. Ab Kontrakten F21 lädt `pipeline/barchart_quarters.py` nach `~/swapdata/quarters`
(je Kontrakt die letzten 270 Tage; 1.482 Kontrakte, 8,7 Mio. Kerzen, geladen 2026-12-30; Hoch und Tief stimmen an 99 % der Tage mit den
Tageskursen überein, 10 von 64.798 Tagen fehlen; Yen mal 100). Zweck: Bruch gegen Limit mit engem Stop nachrechnen, Reihenfolge innerhalb der Tageskerze.

### Optionen auf die Futures (Wunsch 2026-12-29)
Geprüft: Barchart liefert Tageskurse je Option, auch abgelaufene, ab dem ersten Handelstag (z. B. `GCZ25|3500C` 2023-07-10 bis 2025-11-24,
`ZCZ22|700C`), Kurse und Umsatz, aber kein Open Interest und keine Volatilität in der Historie (Volatilität lässt sich ausrechnen). Die
aktuelle Kette kommt je Kontrakt in einer Anfrage (GCG27: 1.262 Optionen). Alle Optionen aller Kontrakte wären Hunderttausende Anfragen,
also auswählen: Strikes um den Kurs. Alt: 838 MB in `/var/cotcube` der alten Maschine, 2020 bis 2022.
Fragen: Option statt Stop beim Bruch (Verlust begrenzt, kein Ausstoppen durch Dochte)? Volatilität als Filter? Große Strikes nahe der Linie?

### Aktien: Ergebnis des ersten Tests (2026-12-30)
776 Aktien und ETFs, nur long, Stop 2 ATR, Spread 0,1 / 0,2 %, gegen zufällige Käufe derselben Aktie im selben Jahr und in derselben Trendlage
(`pipeline/studien/aktien`: ser.py, one.sh, run.mjs, ana.py; Fehler nach Monaten gebündelt, 95 %). Stop mit 3 ATR nachgezogen:
- Bruch einer fallenden Linie über 3 Monate, USA: bis 2014 +0,11 R (±0,09, n 12.939), ab 2015 +0,11 (±0,09, n 14.096); über dem
  200-Tage-Schnitt +0,19 (±0,07), darunter +0,03 (±0,08). ETFs +0,18 (±0,15, n 976). Deutschland ab 2021 +0,05 (±0,13), nicht belegt.
- Kauf an der steigenden Linie: +0,05 / +0,03, nicht belegt. 20-Tage-Hoch: −0,03. 1-2-3 (waagerecht): bis 2014 −0,10. Flagge: −0,19 / −0,14.
- Branchen: Industrie in beiden Zeiträumen +0,19 / +0,20; elf Branchen geprüft, also mit Vorsicht.
Roh ab 2015 +0,12 R je Trade, ein beliebiger Kauf brachte im Schnitt 0,15: Der Vorteil liegt gegenüber gleicher Lage, nicht gegenüber „immer drin“.

### Linien vor ihrer Entdeckung (Fehler, gefunden und behoben 2026-12-30)
Jede Linie geht genau durch ihre letzte Berührung, ihre Steigung kennt man also erst ab diesem Tag. `snapshot` (chart/core.mjs) zeigt sie an
einem Stichtag schon ab der dritten Berührung. Ausmaß bei 10 Märkten: 253 statt 250 Linien je Stichtag, bei 8 von 272 Signalen (3 %) eine
andere oder keine Linie. Betrifft Stichtag, Zufallsdatum, Durchspielen, UAT und frühere Auswertungen; nicht das Frühstück.
Behoben: `known` je Linie (`decodeRows`), Linien erscheinen erst ab diesem Tag. Vorher eröffnete UAT-Konten behalten die alte Regel (`early`)
und weisen es in ihren Regeln aus. Limit gegen Bruch neu gerechnet: Aussage unverändert
(Stop 2 ATR, Ziel 2 R: Bruch +0,04, Limit 0,25 / 0,5 / 1 / 2 ATR davor +0,04 / +0,03 / 0,00 / −0,01 R). Offen: Figuren an Linien neu rechnen.

### Aktien (Wunsch 2026-12-29)
Prüfen, welche Erkenntnisse sich übertragen, bei welchen Aktien, Ländern, Segmenten.
Übertragbar: Swaplines, Bruchregel, 1-2-3 und Figuren, Halten und Abstoßen, R/SQN. Nicht übertragbar: COT (gibt es nur für Futures), Rollen,
Margin. Neu: Kurslücken bei Quartalszahlen, Dividenden, Splits, Short nur eingeschränkt.
Geprüft bei Barchart (5.000 Kerzen je Anfrage, US-Aktien mindestens ab 2007): übernommene Firmen sind da (ATVI), Lehman und Enron
nicht. Ein Test nur mit heute noch gelisteten Firmen wäre geschönt (Überlebende). London (`.LN`), Paris (`.FP`) und Xetra (`.D.DX`)
gehen, aber kürzer (SAP Xetra ab 2020, LVMH ab 2016); Zürich und Tokio unter den probierten Kürzeln nicht.
Entschieden (2026-12-30): nur Aktien, die der User bei tradegate.direct handeln kann. Laut Anbieterseite: über 7.000 Aktien, 7:30–22 Uhr,
keine Ordergebühr, nur Spread, Kauf ab 500 €; Limit, Stop, Trailing Stop, OCO. Kein Leerverkauf gefunden; short nur über Mini Futures auf die
300 liquidesten Aktien. Optionen und Futures dort nicht. Erster Test daher long. Liste und Kurse: `pipeline/barchart_stocks.py`, `~/swapdata/stocks`.

## Signale

### Hurrikan-Signale (2026-12-29, umgesetzt)
Pfeile „Sturm“ im Chart und im UAT, Zufallsdatum „Hurrikan“ (`stormDays` in `chart/events.mjs`). Ergebnis je Trade mit Markt-Einstieg, Stop 2 ATR,
Ziel 2 R, Gebühren, 2001–2024; Klammer: bis 2014 / ab 2015:
- Orangensaft long bei der ersten Florida-Warnung: +1,00 R ± 0,35, n 20 (+0,92 / +1,08)
- Erdgas long nach 2 Tagen ohne neue Golf-Warnung: +0,42 R ± 0,33, n 24 (+0,18 / +0,71)
- Rohöl short nach 1 Tag ohne neue Golf-Warnung: +0,42 R ± 0,31, n 25 (+0,47 / +0,36)
Vorbehalt: wenige Trades, viele Varianten probiert, kein Test an unberührten Daten. Übrige Termine: 264 Varianten, nichts über Zufall.

### Limit vor der Linie gegen Bruch (2026-12-29)
Signaltage (starke Linie nah am Kurs), 42 Märkte ab 2001, Ziel 2 R. Stop 2 ATR: Bruch +0,05 R, Limit 0,25 / 0,5 / 1 / 2 ATR davor
+0,03 / +0,02 / −0,01 / −0,01 R. Stop 1 ATR: Limit um 0; Bruch zwischen −0,11 und +0,08 R, weil bei 18 % der Trades Einstieg und Stop in
derselben Tageskerze liegen. Klären ließe sich das nur mit Stundenkerzen. Als Einstieg `vorlinie` im Durchspielen wählbar.

### Chartfiguren als Signal (umgesetzt 2026-12-29)
Japanische Kerzenmuster und amerikanische Chartfiguren zählen an dem Tag als Signal, an dem sie erkennbar sind.
25 austauschbare Regeln (uat/core/patterns.mjs, Art „signal“ in rules.mjs), jede für long und gespiegelt für short; sie
liefern Auslöser und Ungültig-Punkt. Anzeige in Chart und UAT über chart/figures.mjs, umschaltbar nach Gruppe, Größe und
„nur an Swapline“. Wendepunkte auf drei Ebenen (ab 1,5 / 3 / 6 Tagesspannen).
Messung (118.903 Einstiege, 43 Märkte; Einstieg am Auslöser binnen 5 Tagen, Stop am Ungültig-Punkt, höchstens 20 Tage,
gegen Zufall in gleicher Trendlage mit gleich weitem Stop):
- 1-2-3 mittel mit Einstieg waagerecht an 2: +0,10 R gegen Zufall (±0,06; n 1.695; bis 2014 +0,14, ab 2015 +0,06; long +0,11, short +0,09)
- alle übrigen Figuren: kein belegter Unterschied; Dreieck an Swapline +0,13 (±0,11, n 834), nachträglich ausgesucht
- NR7 und Doji: Ergebnis hängt davon ab, ob am Einstiegstag Tief oder Einstieg zuerst kam; mit Tageskerzen offen
- an Swapline insgesamt 0,00 R gegen Zufall, abseits −0,06 (±0,05)
Lesart des Users (2026-12-29): Einstieg beim Bruch der Linie ab Punkt 2; der Einstieg an 2 ist der Sonderfall der
waagerechten Linie. Regel „123l“: Linie ab 2 über die tieferen Hochs, mindestens eine zweite Berührung, Bruch per
Schlusskurs, wartende Linien mit Preis für morgen. Gemessen (n 14.235): klein −0,01, mittel +0,04 (±0,05), groß 0,00.
Swapline unter bzw. über der Figur (höchstens ½ Tagesspanne hinter dem Auslöser): alle Figuren +0,09 (±0,07, n 3.200),
ohne Linie −0,03 (±0,06, n 4.068); nur SKS +0,14 (±0,17, n 301). Warten auf den Bruch der Linie bringt nichts (−0,03).
Zufallsdaten: „mit vielen Signalen“ (mindestens 4 von 6 Arten in 5 Kerzen) und „Figur mit Linie“. Viele Signale zugleich
sind nicht besser als wenige (4 Arten +0,03 ±0,06, 5 Arten −0,05 ±0,19).
Linien mit Figur (User 2026-12-29: „die SKS wertet die Swapline auf, der Einstieg ist über die Swapline“): Swaplines unter
(short) bzw. über (long) einer Figur der letzten 20 Tage werden hervorgehoben, mit Figur und Linienpreis für morgen; der
Stop der Figur spielt dafür keine Rolle (chart/figures.mjs `upgradedLines`). „Figur mit Linie“ springt auf den Abend vor
dem ersten Schluss jenseits. Messung, Order an der Linie gegen Zufall: mit Figur +0,04 (±0,06, n 10.006), ohne +0,01
(±0,05, n 11.445); Linie über 3 Monate mit Figur +0,08 (±0,06, n 5.008). Vorteil also nicht gesichert.
Offen: Figur ins Ticket übernehmen; Grund des Trades im Protokoll festhalten.

### Trades halten und abstoßen (Auswertung 2026-12-29)
3.183 Ausbrüche in Richtung 200-Tage-Trend: nach 5 Tagen im Minus raus und sonst mit festem Stop halten +0,25 R, Stab
für Stab +0,04 R. Gegen zufällige Einstiege in gleicher Trendrichtung kein Vorsprung. Kandidat für eine Ausstiegsregel.

## Swaplines

### Bruchregel (umgesetzt 2026-12-29)
Bruch = zwei Schlusskurse in Folge jenseits von Linie + Toleranz, oder sofort ein Schluss ab ¾ Tagesspanne (20 Tage)
jenseits der Linie; Dochte dürfen durchstechen. Grundlage: 25.715 erste Schlüsse in 43 Märkten, Fehlbruch (Schluss
binnen 10 Tagen zurück) zwei Schlüsse 55 %, ein Schluss ab ¾ Tagesspanne 47 %, darunter 61–76 %.
Austauschbare Regel mit Parametern (uat/core/rules.mjs, `addRule`), beim Laden angewendet; die v3-Dateien bleiben
unverändert und halten den ersten Docht. Konten halten ihre Regel fest, ältere Konten die alte (Docht).
Offen: Deckel für die Dochttiefe (wäre eine weitere Regel).

### Fächer anzeigen
Linien derselben Seite durch dieselben Punkte = ein Fächer (Technik fertig: groupFans in chart/core.mjs, getestet).
Fehlt: Ränder + Bereich im Chart und im UAT-Chart; Fächer zählt in Signal- und Scheren-Tagen als eins.
Nähe = im Bereich oder innerhalb der Toleranz zum näheren Rand; Bruch = Schluss jenseits des äußeren Randes.
Design noch besprechen.

### Rücken-Linie (Retest)
Eine gebrochene Linie wieder einblenden (gestrichelt, Rolle getauscht), wenn der Kurs innerhalb eines Fensters von der
anderen Seite zurückkommt. Fenster = Anteil am Alter der Linie, einstellbar; ein globales Fenster (~20 %) war so gut
wie je Markt. Signal = Kurs läuft heran.

### Signal-Benachrichtigung
Im Spiel melden, wenn ein Signal stimmt (Kurs erreicht Punkt 2), auch wenn kein Einstieg möglich war. Signal und
Einstieg getrennt protokollieren. Auswertung: Signal stimmt in 20–24 % der Fälle.

### COT als Hinweis
COT-Signal (55 Wochen) in Handelsrichtung verbesserte das Halten über 60 Tage in beiden Zeiträumen (2010–19 / 2020–25),
aber t < 2, SQN ≤ 1, viele Filter getestet. Nur als Hinweis anzeigen, keine Regel. 156 Wochen kippt ins Minus.

### Spielregeln offen
Wie weit über der Linie zählt ein Ausbruch? Wann wird Stab für Stab nachgezogen?

### Ablaufregel für Linien, die nie brechen
Linien, die sich vom Kurs entfernen (obere steigend, untere fallend), brechen nie und sammeln sich als Zombies.
Ideen: höchste Zeit seit der letzten Berührung oder höchster Abstand zum Kurs in Tagesspannen.

### Deckel für die Deviation bei steilen Linien
Die zeitliche Toleranz (Deviation) mal Steigung erzeugt bei steilen Linien „Phantompunkte“ weit neben dem Kurs.
Messung 2026-12-27 (logarithmische Linien, mittlere Toleranz, Deviation −0,5/+2): bei GC, CL und ZN zählen 34–40 %
aller Berührungspunkte nur dank der Deviation; ohne sie lägen sie außerhalb der Toleranz.
Deckel in Preis-Ticks oder abhängig von der Steigung.

### Definition von „Nähe“
Vorläufig: halbe durchschnittliche Tagesspanne der letzten 20 Tage (im Chart einstellbar). Endgültige Definition offen.

## Daten

### Rolltag des laufenden Monats ist vorläufig (2026-12-29)
Die Rollregel zählt vom letzten Handelstag des Monats zurück. Vor Monatsende verschob sich der Rolltag beim Neubau um einen Tag (NG, ZM, OJ
im Dezember 2026), dadurch ändern sich alle früheren bereinigten Kurse um denselben Faktor (0,3 bis 2 %). Vor dem Live-Betrieb festhalten:
einmal gerollt bleibt gerollt, sonst passen Kurse und Linien eines laufenden Kontos nicht mehr zusammen.

### Neue COT-Märkte
SOFR-3M (Nachfolger von GE), ZB 30Y, UB Ultra Bond, ZQ Fed Funds, MSCI EM und EAFE (ICE), Canola (ICE), Brent (NYMEX).
Braucht eine Kursquelle.

### Folgebewegungen zwischen Märkten (geprüft 2026-12-30, Ergebnis: nichts Handelbares)
Großer Tag in Markt A (ab 2,5 normalen Tagen), Reaktion in Markt B ab der nächsten Eröffnung über 1 bis 10 Tage; alle Paare aus 43 Märkten
und 8 Gruppen, 39.438 Kombinationen, gesucht bis 2018, nachgeprüft ab 2019, 1.000 Zufallsvergleiche (`pipeline/studien/folgen`).
197 Auffälligkeiten (|t| >= 3), Zufall 181; danach bestätigt 9, Zufall 5 (bis 12 normal). Nicht geprüft: Bedingungen aus mehreren Märkten zugleich, Auslöser aus Nachrichten.

### Ausschläge erklären und Muster suchen (Plan 2026-12-30, Pause bis 2027-01-03, Start noch nicht bestätigt)
1.528 Ausschläge ab 3,5 normalen Tagen an 816 Tagen seit 2000 (`pipeline/studien/folgen/ausschlag.mjs`, Einzelfall: `fall.mjs`). Je Ausschlag eine Karte:
Ursache mit Quelle (Wikipedia Portal:Current events je Tag, Websuche), Art, damals bekannt oder erst später, Verlauf im Markt selbst, verzögerte
Bewegungen woanders und deren eigene Ursache. Ursache ohne Blick auf den weiteren Kurs zuordnen, sonst „unbekannt“. Muster bis 2018 suchen, ab 2019
prüfen. Zuerst die 181 Tage ab 5 normalen Tagen. Probe: BSE 2003, Flash Crash 2010, Franken 2015, Kupfer 2025.
