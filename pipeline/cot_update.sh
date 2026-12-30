#!/bin/sh
# New COT report? The CFTC's yearly files say when they were last changed. If newer: fetch + distribute as pepe (owner of
# /var/cotcube/cftc), then compute cot_net.json (~20 min). Exit 0 = new, 3 = nothing new, other = error (old state stays).
set -eu
P=$(cd "$(dirname "$0")" && pwd); C=${COTDIR:-$HOME/swapdata/cot}; RUBY=${PEPERUBY:-/home/pepe/.rvm/wrappers/default/ruby} # only there are the gems of cftcsource
Y=$(date +%Y); [ "$(date +%m)" = 01 ] && YS="$((Y - 1)) $Y" || YS=$Y
new= have=
for y in $YS; do # the file of a new year only exists with its first report
  h=$(curl -sSI -m 60 "https://www.cftc.gov/files/dea/history/deahistfo$y.zip" | tr -d '\r')
  case $(echo "$h" | head -1) in *' 200'*) have="$have $y"; new="$new$y $(echo "$h" | grep -i '^last-modified:' | cut -d' ' -f2-);";; *' 404'*) ;; *) echo "CFTC antwortet nicht: $(echo "$h" | head -1)"; exit 1;; esac
done
[ -n "$have" ] || { echo "keine Datei bei der CFTC"; exit 1; }
[ "$new" = "$(cat "$C/stand" 2>/dev/null)" ] && { echo "kein neuer Bericht"; exit 3; }
T=$(mktemp -d /tmp/cot.XXXXXX); chmod 1777 "$T"; trap 'rm -rf "$T"' EXIT
sudo -H -u pepe "$RUBY" "$P/cot_fetch.rb" $have > "$C/fetch.log" 2>&1 || { tail -3 "$C/fetch.log"; exit 1; }
sudo -H -u pepe "$RUBY" "$P/cot_net_all.rb" "$T/cot_net.json" > "$C/net.log" 2>&1 || { tail -3 "$C/net.log"; exit 1; }
/usr/local/bin/python3.13 -I - "$T/cot_net.json" "$C/pub/cot_net.json" <<'PY'
import json, os, sys
new, old = (json.load(open(f)) for f in sys.argv[1:])
last = lambda d: max(w[-1][0] for s in d.values() for w in s.values() if w)
num = lambda d: sum(len(w) for s in d.values() for w in s.values())
if set(old) - set(new) or any(set(old[s]) - set(new[s]) for s in old): sys.exit('Märkte fehlen')
if last(new) < last(old) or num(new) < num(old) * .98: sys.exit(f'älter oder kleiner als vorher: {last(new)}, {num(new)} statt {num(old)} Signale')
with open(sys.argv[2] + '.neu', 'w') as f: json.dump(new, f, separators=(',', ':'))
os.replace(sys.argv[2] + '.neu', sys.argv[2])
print(f'COT bis {last(new)}, {num(new)} Signale (vorher {num(old)})')
PY
echo "$new" > "$C/stand"
