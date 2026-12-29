#!/bin/sh
# All swaplines with the newest prices, as user claude: series -> lines (lin + log) -> packed files for the page.
# Works in $B/new and swaps it in only when everything is complete; the build before stays as $B/old.
# Usage: sh pipeline/rebuild_daily.sh [Ordner]   (default ~/swapdata/build; then: PUB=<Ordner>/cur/all/pub sh pipeline/site.sh)
set -eu
B=${1:-$HOME/swapdata/build}; P=$(cd "$(dirname "$0")" && pwd); N=$B/new
export RUBY=${RUBY:-/usr/local/bin/ruby} GEM=${GEM:-$P/../../cotcube-swaplines} SER=$N/series JOBS=${JOBS:-6}
mkdir -p "$B"; exec 9>"$B/lock"; lockf -s -t 0 9 || { echo "läuft schon"; exit 1; }
rm -rf "$N"; mkdir -p "$N/all/pub"
st() { echo "$(date '+%F %T') $*" | tee -a "$B/rebuild.log"; }
fail() { st "FEHLER: $*"; exit 1; }
st "1/3 Reihen"; OUT=$N $RUBY "$P/build_series.rb" > "$N/build.log" 2>&1 || fail "Reihen, siehe $N/build.log"
export OUT=$N/all
st "2/3 Linien"; sh "$P/run_scan.sh" > "$N/run.log" 2>&1 || fail "Linien, siehe $N/run.log"
[ -s "$OUT/errors" ] && fail "$(head -3 "$OUT/errors" | tr '\n' ' ')"
st "3/3 Packen"; cd "$OUT"; ls -d */ | grep -v pub | tr -d / | xargs -I{} -P "$JOBS" "$RUBY" "$P/pack.rb" {} pub > "$N/pack.log" 2>&1 || fail "Packen, siehe $N/pack.log"
"$RUBY" "$P/pack.rb" GC pub >> "$N/pack.log" 2>&1 # once more alone: writes the complete markets.json
M=$(ls pub/market_*.json | wc -l | tr -d ' '); L=$(ls pub/v3/lines_*.txt | wc -l | tr -d ' ')
[ "$M" -ge 40 ] && [ "$L" -eq $((M * 2)) ] || fail "$M Märkte, $L Liniendateien"
cd "$B"; rm -rf old; [ -d cur ] && mv cur old; mv new cur
st "fertig: $M Märkte"
