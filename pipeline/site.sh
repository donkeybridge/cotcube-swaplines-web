#!/bin/sh
# Puts page and data together as a plain folder for a web server (jail "swaplines", README). No secrets, no own process.
# Usage: sh pipeline/site.sh [ZIEL]   (default /usr/local/www/swaplines)
# Builds ZIEL/v-<time>, checks it, then turns the link ZIEL/current; the version before stays for going back.
set -eu
Z=${1:-/usr/local/www/swaplines}; R=$(cd "$(dirname "$0")/.." && pwd)
PUB=${PUB:-$HOME/swapdata/build/cur/all/pub}; EV=${EV:-$HOME/swapdata/events/pub/events.json}; COT=${COT:-$HOME/swapdata/cot/pub/cot_net.json}
V=v-$(date +%Y%m%d-%H%M%S); N=$Z/$V
trap 'rm -rf "$N"' EXIT
mkdir -p "$N/v3" "$N/uat/core"
cp "$R"/chart/*.mjs "$N/"; cp "$R"/uat/core/*.mjs "$N/uat/core/"
cp "$PUB"/markets.json "$PUB"/market_*.json "$N/"; cp "$PUB"/v3/lines_*.txt "$N/v3/"; cp "$EV" "$COT" "$N/"
{ printf '<!doctype html>\n<html lang="de"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">\n'
  printf '<style>*{box-sizing:border-box}body{margin:0}[hidden]{display:none!important}</style></head><body>\n'
  cat "$R/chart/index.html"; printf '\n</body></html>\n'; } > "$N/index.html"
M=$(ls "$N"/market_*.json | wc -l | tr -d ' '); L=$(ls "$N"/v3/lines_*.txt | wc -l | tr -d ' ')
[ "$M" -ge 40 ] && [ "$L" -eq $((M * 2)) ] || { echo "FEHLER: $M Märkte, $L Liniendateien" >&2; exit 1; }
find "$N" -type f -size 0 | grep . && { echo "FEHLER: leere Dateien" >&2; exit 1; }
node "$R/pipeline/breakfast.mjs" "$N"
chmod -R a+rX "$N"
trap - EXIT
ln -sfn "$V" "$Z/current"
ls -d "$Z"/v-* | sort -r | tail -n +3 | xargs rm -rf
echo "$V: $M Märkte, letzter Tag $(grep -oE '"to":"[0-9-]{10}"' "$N/markets.json" | cut -d'"' -f4 | sort | tail -1)"
