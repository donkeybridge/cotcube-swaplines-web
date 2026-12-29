# UAT-Fundament (Phase 4) und Sitzungen (Phase 5)

Reine Module ohne Oberfläche, lauffähig im Browser und unter node (keine Abhängigkeiten, SHA-256 über WebCrypto).
Tests: `node --test 'uat/test/*.test.mjs'`

| Modul | Zweck |
|---|---|
| `core/canon.mjs` | kanonisches JSON (sortierte Schlüssel), SHA-256 |
| `core/log.mjs` | Ereignisprotokoll als Hash-Kette: `append`, `verifyChain` (erste kaputte Stelle mit Grund), Schema-Version |
| `core/migrate.mjs` | Hochstufen alter Ereignisse im Speicher (v1 → v2), gespeicherte Ereignisse bleiben unverändert |
| `core/state.mjs` | Kontostand, Position, Orders, Stash, Tag aus dem Protokoll; Kontrollpunkte pro Monat; Migration mit neuem Kontrollpunkt |
| `core/store.mjs` | Speicher-Schnittstelle `{ get, set, list, delete }`: Arbeitsspeicher, localStorage, Server (Platzhalter bis Phase 5); Monatsstücke `uat/<Sitzung>/<JJJJ-MM>`; Anker-Historie |
| `core/dbstore.mjs` | Server-Speicher über die db-Fähigkeit des Artifacts (ein Dokument je Schlüssel in `kv`), gleiche Schnittstelle inkl. `delete` |
| `core/backup.mjs` | Sicherung `SWB1:` + base64(gzip(JSON)); Import prüft Format, Kette und Anker |
| `core/calendar.mjs` | Berliner Zeit, Sperrfenster 15:30–22:30, abgerechnete echte Handelstage (neue Kerze ab 22:30), historische Pause 24.12.–01.01.; Zeitpunkte der neuen Kerzen (`rollovers`), letzter abgerechneter echter Handelstag |
| `core/session.mjs` | Sitzungen (Phase 5): verdeckter Zufallsstarttag 2015–2025 (320 Tage Vorlauf), `sync` hängt pro vergangenem 22:30 eine Kerze an (vor der Pause: Einstiegsorders löschen, Pause in Nullzeit), Kontrollpunkt pro echtem Monat, Datumsanzeige als echte Kalendertage rückwärts ab heute, Sitzungsansicht, Sitzungsliste, Speichern mit Anker, Öffnen mit Ketten- und Ankerprüfung, Löschen (`deleteSession`: Monatsstücke, Anker, Listeneintrag) |
| `core/orders.mjs` | Orders (Phase 6): Market, Limit, Stop, Stop-Limit, Swapline-Order, OCO, Gültigkeit in Handelstagen (Standard 10, höchstens bis Kontraktende; kein „bis auf Widerruf“, am letzten Tag des Kontrakts enden alle Orders, auch geparkte), Sperrfenster; Füllregel je Balken (Orderpreis, bei Lücke Open; OCO: nächste am Open gewinnt); `sync` füllt vor der Kerze, danach Ablauf und Nachziehen der Swapline-Orders; Gebühr je Kontrakt und Seite (Parameter `fee`, Standard 2,5 $) |

Übungskonto (`params.practice` in `session.start`): eigene Uhr, die auf der letzten Kerze steht (`sessionNow`); `step`
holt die nächste Kerze aller Märkte, ohne Sperrzeit. Zurück geht es nie; das Zurückblättern in der Oberfläche ist nur
Ansicht. Echtzeit-Konten lehnen `step` ab. Ausstiege schließen höchstens die offene Position; ist der Markt flach,
enden seine übrigen Ausstiegsorders (`order.autocancel`, „Position geschlossen“).

Kontraktende mit offener Position: ab 5 Kerzen vorher Alarm (`rollIn`). Gerollt wird nur auf Entscheidung des Spielers
(`roll.plan`, dann `position.roll` zum letzten Schlusskurs: Trade, 1 R und Schutz-Stop bleiben, zwei Gebühren, jeder
Kontrakt rechnet mit seinem Faktor). Ohne Entscheidung läuft in den letzten 3 Kerzen der Auto-Ausstieg, spätestens zum
letzten Schlusskurs wird geschlossen. In denselben letzten 3 Kerzen gibt es keinen Einstieg mehr, auch
kein Nachkaufen und auch nicht bei geplantem Rollen: neue Einstiegsorders werden abgelehnt, wartende laufen am Abend davor
aus (`entryClosed`, `entriesEnd`). Am Abend der letzten Kerze zählt schon der neue Kontrakt. Auto-Ausstieg „Stab für Stab“ (`exit.auto`, `trailStop`): Stop 1 Tick hinter der
letzten Kerze, die kein Innenstab ist, nur in Richtung Kurs; je Position einschaltbar.

Austauschbare Regeln (`core/rules.mjs`): `addRule('break' | 'stop' | 'signal', id, { label, params, fn })`. Gespeichert wird nur
`{ id, …Parameter }`; Felder in Chart und UAT entstehen aus `params`. Die Funktionen sehen nur heute und die
Vergangenheit. Eine benutzte Regel nicht mehr ändern, sondern unter neuer id anlegen (Konten halten ihre Regel fest).

Chartfiguren (`core/patterns.mjs`): Regeln der Art `signal` mit `group`, `names` und `short` (je long/short). Geschrieben
wird nur die Long-Seite, short sieht dieselben Kerzen auf dem Kopf. `fn(ctx, params)` gibt `{ trigger, invalid, points }`
oder null zurück; `ctx.bar(k)` ist die Kerze vor k Tagen, `ctx.piv(level, n)` der n-letzte bekannte Wendepunkt.

Ereignistypen: `session.start`, `order.place`, `order.modify`, `order.cancel`, `order.stash`, `order.restore`,
`order.autocancel` (Spielleiter vor der Pause), `fill`, `day.settle`, `pause.skip`, `ruleset.change`, `checkpoint`,
`margin.call`, `margin.clear`, `roll.plan`, `position.roll`, `exit.auto`.

Hash = SHA-256(Hash des Vorgängers + kanonisches Ereignis ohne `hash`). Ein bearbeitetes, entferntes, vertauschtes
oder eingefügtes Ereignis bricht die Kette ab dieser Stelle.

Migrationen: für jede ältere Schema-Version liegt unter `test/fixtures/log_v<N>.json` ein eingechecktes Beispielprotokoll
mit von Hand nachgerechnetem Kontostand. Jede neue Fassung muss alle laden, prüfen und zum selben Ergebnis kommen.
`test/make_fixtures.mjs` schreibt sie einmalig, danach werden sie nicht mehr neu erzeugt.

## Durchspielen im Chart

`core/play.mjs`: eine Strategie (Einstieg + Stop + Ziel) auf einem Markt ab einem Tag, ohne Speicherung. Einstiege und Stops sind
Regeln der Arten `entry` und `pstop` (`addRule`). Jede Kerze läuft durch `candle()` aus `core/session.mjs`, dieselbe Funktion wie im
UAT-Konto. Unterschied zum Konto: gerollt wird von selbst (abschaltbar), das Ziel geht dabei mit.
