# cotcube-swaplines-web

Alles rund um die Swaplines, was nicht der Finder selbst ist (der liegt als Gem in `cotcube-swaplines`):

- `pipeline/`: Datenaufbereitung auf n1h01 (Gesamtlauf, Packen fürs Web, COT-Netto-Signale)
- `chart/`: Mehrmarkt-Chart (Artifact), `index.html` ist die aktuell veröffentlichte Fassung; `legacy/` ist der Stand vor dem Umbau als Testreferenz; `test/` die Test-Suite (`node --test 'chart/test/*.test.mjs'`)
- später: UAT (Handelssimulator)
