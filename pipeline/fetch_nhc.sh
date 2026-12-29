#!/bin/sh
# Hurricane data for the event calendar (phase 8), Atlantic basin, as known back then:
#   a-decks  aal<NN><YYYY>.dat.gz: every forecast incl. the official NHC one (OFCL) with issue time
#   b-decks  bal<NN><YYYY>.dat.gz: best track (cleaned up afterwards -> reference only, look-ahead!)
#   HURDAT2  best track 1851-today (reference only)
# Source: ftp.nhc.noaa.gov (public domain). Polite: 1 request per second, existing files are skipped.
# Usage: fetch_nhc.sh [first_year] [last_year]   default 1998..2025, target $OUT (default ~/swapdata/events/nhc)
set -eu
FIRST=${1:-1998}; LAST=${2:-2025}; OUT=${OUT:-$HOME/swapdata/events/nhc}
BASE=https://ftp.nhc.noaa.gov/atcf/archive
mkdir -p "$OUT"
get() { [ -s "$2" ] && return 0; curl -sfL -m 120 -o "$2.part" "$1" && mv "$2.part" "$2" || { rm -f "$2.part"; echo "FEHLER $1"; }; sleep 1; }

get https://www.nhc.noaa.gov/data/hurdat/ "$OUT/hurdat_index.html"
h=$(grep -o 'hurdat2-1851-[0-9-]*\.txt' "$OUT/hurdat_index.html" | grep -v nepac | sort | tail -1)
[ -n "$h" ] && get "https://www.nhc.noaa.gov/data/hurdat/$h" "$OUT/$h"

y=$FIRST
while [ "$y" -le "$LAST" ]; do
  mkdir -p "$OUT/$y"
  idx=$(curl -sfL -m 60 "$BASE/$y/" || true); sleep 1
  for f in $(printf '%s' "$idx" | grep -o 'href="[ab]al[0-9]*\.dat\.gz"' | sed 's/href="//;s/"//' | sort -u); do
    get "$BASE/$y/$f" "$OUT/$y/$f"
  done
  echo "$y fertig: $(ls "$OUT/$y" | wc -l | tr -d ' ') Dateien" | tee -a "$OUT/status"
  y=$((y + 1))
done
# the official forecasts alone, for build_events.py (the decks hold gigabytes of model runs)
mkdir -p "$OUT/ofcl"
for f in "$OUT"/[12]*/aal*.dat.gz; do zcat < "$f" | grep -a ', OFCL,' > "$OUT/ofcl/$(basename "$f" .dat.gz).txt" || true; done
echo "ALLES FERTIG" | tee -a "$OUT/status"
