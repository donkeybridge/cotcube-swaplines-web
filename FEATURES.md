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

## Signale

### Chartfiguren als Signal (2026-12-29)
Japanische Kerzenmuster (gelten an einem Tag) und amerikanische Chartfiguren (gelten über einen Zeitraum) sollen als
Signal zählen, wenn ihre Konstellation erfüllt ist. Gebaut als austauschbare Regeln wie Bruch und Stop
(uat/core/rules.mjs, neue Art „signal“ mit Parametern); eine Regel sieht nur heute und die Vergangenheit.
- Ergebnis je Figur: Name, Richtung, von–bis, Auslöser (Preis), Punkt, an dem sie ungültig wird (= Vorschlag Schutz-Stop)
- Kerzen: Hammer / Hanging Man, Shooting Star / Inverted Hammer, Doji, Engulfing, Harami, Piercing / Dark Cloud,
  Morning / Evening Star, Three White Soldiers / Black Crows, Marubozu, Tweezer
- Figuren: 1-2-3 (auch auf mehreren Ebenen), Doppel- und Dreifachtop/-boden, Schulter-Kopf-Schulter, Dreiecke, Keile,
  Flaggen, Rechteck, Cup and Handle; dazu Innen- und Außenstab, NR7, Kurslücken
- Dreiecke, Keile und Rechtecke lassen sich aus vorhandenen Swaplines ableiten (Schere)
- Figur gilt erst am Tag, an dem sie erkennbar ist (Wendepunkte brauchen Folgekerzen): kein Vorgriff
- jede Figur einzeln gegen Zufall in gleicher Trendrichtung messen, Zusammentreffen (Figur an einer Swapline) getrennt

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

### Neue COT-Märkte
SOFR-3M (Nachfolger von GE), ZB 30Y, UB Ultra Bond, ZQ Fed Funds, MSCI EM und EAFE (ICE), Canola (ICE), Brent (NYMEX).
Braucht eine Kursquelle.
