#!/bin/sh
# Fetches the event data that come from here without US access (Fed, FRED/ALFRED, EIA) and builds events.json anew.
# USDA waits for the US name server, hurricanes for the season (fetch_nhc.sh). The old file stays unless the new one is complete.
set -eu
P=$(cd "$(dirname "$0")" && pwd); E=${EREIGNISSE:-$HOME/swapdata/events}; PY="/usr/local/bin/python3.13 -I"
rm -rf "$E/alfred.neu"
$PY "$P/fetch_termine.py" > "$E/termine.log" 2>&1 || { tail -3 "$E/termine.log"; exit 1; }
OUT=$E/alfred.neu $PY "$P/fetch_alfred.py" > "$E/alfred.log" 2>&1 || { tail -3 "$E/alfred.log"; exit 1; }
[ "$(ls "$E/alfred.neu" | wc -l)" -ge "$(ls "$E/alfred" | wc -l)" ] || { echo "ALFRED unvollständig"; exit 1; }
rm -rf "$E/alfred.alt"; mv "$E/alfred" "$E/alfred.alt"; mv "$E/alfred.neu" "$E/alfred"
$PY "$P/build_events.py" "$E/pub/events.neu.json" > "$E/build.log" 2>&1 || { tail -3 "$E/build.log"; exit 1; }
$PY - "$E/pub/events.neu.json" "$E/pub/events.json" <<'PY'
import json, os, sys
new, old = (json.load(open(f))['events'] for f in sys.argv[1:])
if len(new) < len(old): sys.exit(f'weniger Termine als vorher: {len(new)} statt {len(old)}')
os.replace(*sys.argv[1:])
print(f'{len(new)} Termine, {len(new) - len(old)} neu, letzter {new[-1][0]} {new[-1][1]}')
PY
