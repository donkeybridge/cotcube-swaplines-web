# Pipeline

Skripte, die auf n1h01 die Daten für den Chart erzeugen. Bisher lagen sie in `/tmp` auf n1h01;
die Pfade darin zeigen noch dorthin (`/tmp/swaptest/all`, `/tmp/swaptest/cotcube-swaplines`).

| Skript | Zweck |
|---|---|
| `run_all.sh` | Swaplines für alle 44 Märkte × 6 Toleranzen (Ticks) × 3 Deviations, ganze Historie, 7 Teile parallel. Braucht Pepes RVM-Ruby 3.2.2 (die C-Erweiterung ist dagegen gebaut). Ausgeschlossen: GE, BJ, R6, DL. |
| `run_fix.sh` | wie `run_all.sh`, nur für eine feste Marktliste (Nachrechnung nach dem Rundungs-Fix) |
| `pack.rb`, `pack_done.sh` | packt fertige Märkte fürs Web: `market_<S>.json` (Kurse, Rollen, Meta) und `lines_<S>_<dev>.txt` (Base64 von gzip-JSON, Steigung in Ticks/Tag); `markets.json` als Index |
| `make_cot_net.rb` | `cot_net.json` (COT-Netto-Signale 26/55 Wochen) aus der COT-Backtest-Tabelle |
| `cot_net_all.rb` | `cot_net.json` direkt aus cftcsource (26/55/156 Wochen, bis zum letzten Bericht); als pepe laufen lassen, ~20 min; ersetzt make_cot_net.rb + cot_net156.rb |
| `cot_net156.rb` | ergänzt 156 Wochen über cftcsource; als pepe laufen lassen (schreibt Cache nach `/var/cotcube/cftc/series`) |
| `backtest_all.rb`, `mt_all.rb` | alter COT-Backtest (Event-Studie, Markttechnik-Einstieg, Voigt-Ausstieg) |
| `mt_one.rb`, `mt_exit.rb`, `stab_exit.rb`, `stab_var.rb` | Einzeltrade-Simulationen (Markttechnik, Stab für Stab und Varianten) |

Tickgrößen-Korrekturen gegenüber `symbols.csv`: SB 0,01, KC 0,05, CT 0,01, J6 0,00005.
| fetch_nhc.sh | Hurrikan-Daten (NHC a-/b-decks 1998–2025, HURDAT2) nach ~/swapdata/events/nhc für den Ereigniskalender (Phase 8) |
| fetch_alfred.py | US-Konjunkturdaten (13 Reihen) mit Veröffentlichungstagen und Erstwerten aus ALFRED nach ~/swapdata/events/alfred; Schlüssel FRED= in ~/.config/cotcube/keys |
| fetch_usda.py | WASDE-Archiv und NASS Quick Stats ab 2000 über einen Rechner in den USA nach ~/swapdata/events/usda |
| fetch_termine.py | Fed-Sitzungen, Leitzins, EIA-Lager, Konjunkturreihen mit allen Datenständen nach ~/swapdata/events |
| barchart_quarters.py | Viertelstundenkurse ab 2021 je Kontrakt nach ~/swapdata/quarters; fortsetzbar, `OUT=` für anderen Ordner |
| barchart_stocks.py | Tageskurse von Aktien und ETFs ab 2000 nach ~/swapdata/stocks (Liste in list.csv), um Splits bereinigt |
| barchart_daily.sh | **Tagesabschluss** `early` (Mo–Fr 20:45: Getreide, Fleisch, Softs), `eod` (Di–Sa 0:05: alle Märkte, Termine, COT), `nachlauf` (Di–Sa 6:15: endgültiges Volumen und Open Interest, Korrekturen, Versäumtes); Zeiten in `pipeline/cron.swaplines`, Protokoll `~/barchart/daily.log`, Offenes in `~/swapdata/offen` |
| events_update.sh | holt Fed, FRED/ALFRED und EIA neu und baut events.json (~3 min); USDA erst mit US-Nameserver, Hurrikane erst zur Saison |
| cot_update.sh, cot_fetch.rb | fragt die CFTC nach einem neuen Bericht; nur dann laden (als pepe, dessen Ruby 3.2.2) und `cot_net.json` rechnen (~20 min) |
| rebuild_daily.sh | alle Linien mit den neuesten Kursen neu nach ~/swapdata/build, schaltet erst um, wenn alles vollständig ist |
| breakfast.mjs | rechnet das Frühstück (`breakfast.json`), wird von site.sh aufgerufen |
| build_events.py | baut daraus `events.json` (Termine mit Werten) für Chart und UAT |

WASDE 2010–2016 gibt es im Archiv nur als PDF. `build_events.py` liest dafür Textfassungen aus `usda/wasde_pdftext/`, einmalig
erzeugt am 2026-12-29 mit `pdftotext -layout` (graphics/poppler-utils, danach wieder entfernt). Gegenprobe: Der Vormonatswert
jedes Berichts stimmt mit dem Bericht davor überein (322 Berichte ab 2000). Mitteilungen ohne Tabellen und unveränderte
Neuausgaben werden ausgelassen; 28.10.2008 ist eine außerplanmäßige Korrektur.

## Eigene Seite auf n1h01 (Jail `swaplines`)

| Datei | Zweck |
|---|---|
| `site.sh` | legt Seite und Daten nach `/usr/local/www/swaplines/v-<Zeit>` und schaltet `current` um; die vorige Fassung bleibt liegen |
| `jail/nginx.conf` | nginx im Jail, liefert nur Dateien aus |

Zugriff nur über einen SSH-Tunnel: `ssh -p 55022 -L 8080:10.0.182.173:80 <Benutzer>@n1h01`, dann `http://localhost:8080`. Ohne `localhost`
oder HTTPS verweigert der Browser die Prüfsummen des UAT. UAT-Konten liegen dort im Browser, nicht auf dem Server.
`cot_net.json` liegt in `~/swapdata/cot/pub`, der Stand der CFTC-Datei dazu in `~/swapdata/cot/stand`.

Der Tagesabschluss nimmt das Repo, wie es gerade ausgecheckt ist, auch einen Feature-Branch. Fällt Termine oder COT aus, bleiben
die alten Daten; fallen die Linien aus, bleibt die ganze Seite. Im Frühstück steht, wenn die Kurse nicht vom letzten Handelstag sind.

So wurde der Jail angelegt (2026-12-29, Start beim Booten über `bastille_enable=YES`):

    bastille bootstrap 15.1-RELEASE
    install -d -o claude -g claude /usr/local/www/swaplines && sh pipeline/site.sh
    bastille create swaplines 15.1-RELEASE 10.0.182.173 bastille0
    bastille mount swaplines /usr/local/www/swaplines /usr/local/www/swaplines nullfs ro 0 0
    pkg -r /usr/local/bastille/jails/swaplines/root -o REPOS_DIR=/usr/local/etc/pkg/repos install -r o0_wtf nginx-lite
    cp pipeline/jail/nginx.conf /usr/local/bastille/jails/swaplines/root/usr/local/etc/nginx/nginx.conf
    bastille sysrc swaplines nginx_enable=YES && bastille restart swaplines
