# Feature-Wünsche (geparkt)

Gesammelte Wünsche, die bewusst noch nicht umgesetzt werden. Neue Einträge oben, mit Datum.

## UAT

### Buchhaltung in R nach Van Tharp (Phase 7, 2026-12-29)
Entschieden: Einstieg nur mit Stop (sonst gesperrt). 1 R = (Einstieg − Stop) × Kontrakte × Multiplikator in echten $.
Positionsgröße: das Ticket rechnet die Kontraktzahl für 1 % Kontorisiko vor (Schritte 0,01), Abweichung erlaubt und
protokolliert. Trade = flach bis flach je Markt; Nachkauf gehört zum Trade, 1 R wächst mit; Roll beendet ihn nicht.
Kennzahlen: Erwartungswert, SQN (n bis 100), Trefferquote, ⌀ Gewinn/Verlust in R, größter Drawdown in R,
Verteilung der R-Vielfachen als Bild; Signale ohne Einstieg getrennt. Live-Kriterium: SQN ≥ 2,5 nach 100 Trades.

### Positionen bewusst rollen (2026-12-28)
Orders enden schon mit ihrem Kontrakt (umgesetzt). Positionen sollen ebenso bewusst gerollt werden, statt mit der
durchlaufenden Kursreihe stillschweigend mitzulaufen:
- vor dem Kontraktwechsel Hinweis im Konto (Resttage), am Wechsel ohne Rollen: Position schließen oder Regel festlegen
- Rollen als eigene Aktion: alter Kontrakt raus, neuer rein, Kosten (Gebühr beider Seiten) und Preisabstand im Protokoll
- **Stop-Abstand:** ein Schutz-Stop vom alten Kontrakt bedeutet im neuen einen anderen Kurs (Preisabstand zwischen den
  Kontrakten). Darauf hinweisen, sobald es relevant wird: beim Rollen einer Position, die einen Stop hatte, oder wenn
  eine Ausstiegsorder mit dem Kontrakt endet, während die Position bleibt

### Live: Spieldatum = echtes Datum (2026-12-28)
Erreicht ein Markt eines Kontos das Ende der Daten (Spieldatum = echtes Datum, Handel gegen Live-Daten), gibt es an
Samstagen, Sonn- und Feiertagen keine neuen Kurse. Abfangen:
- kein „Daten zu Ende“, sondern „wartet auf den nächsten Kurs“; die Kerze kommt nach, sobald der Abruf sie liefert
- US-Feiertage (CME geschlossen) sind im deutschen Kalender Handelstage: keine Kerze erwarten, kein Fehler
- der tägliche Abruf läuft erst morgens (06:15) mit abgeschlossenen Tagen: um 22:30 ist der Tageskurs noch nicht da,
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

### Margin-UAT: Konto statt Einzelmarkt (2026-12-27)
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

## Swaplines

### Bruchregel (entschieden 2026-12-29)
Bruch = zwei Schlusskurse in Folge jenseits der Linie; Dochte dürfen durchstechen. Bisher endet eine Linie am ersten
Bar jenseits der Linie (Docht reicht). Auswertung 43 Märkte: Fehlbrüche Docht 76 %, ein Schluss 65 %, zwei Schlüsse
55 %, zwei Schlüsse besser in 43 von 43 Märkten. Umsetzung in bin/lines_merge.rb, danach alle v3-Dateien neu rechnen
(nur der Ruby-Schritt) und hochladen. Offen: Deckel für die Dochttiefe.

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

### Neue COT-Märkte
SOFR-3M (Nachfolger von GE), ZB 30Y, UB Ultra Bond, ZQ Fed Funds, MSCI EM und EAFE (ICE), Canola (ICE), Brent (NYMEX).
Braucht eine Kursquelle.
