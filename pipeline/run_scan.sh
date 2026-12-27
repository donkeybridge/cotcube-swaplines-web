#!/bin/sh
# All markets x tolerances x deviations with Core.scan: one export per market for all 18 configs, then one merge per
# config. Markets run in parallel (JOBS). Excluded: GE BJ R6 DL (illiquid / flapping) and LS (contract discontinued).
# env: SER (series dir), OUT (results), GEM (cotcube-swaplines checkout with built ext), RUBY, JOBS
RUBY=${RUBY:-/usr/home/pepe/.rvm/rubies/ruby-3.2.2/bin/ruby}
GEM=${GEM:-$HOME/swaplines-gem}
SER=${SER:-/var/cotcube/swaplines_v3/series}
OUT=${OUT:-/tmp/swaptest/all_v3}
JOBS=${JOBS:-1}
export RUBY GEM SER OUT
mkdir -p $OUT
MARKETS=$(awk -F, 'NR>1 && $1!~/^(GE|BJ|R6|DL|LS)$/ {print $2","$1","$7}' $SER/../usability.csv | sort | cut -d, -f2,3)
one() {
  sym=${1%%,*}; tick=${1##*,}
  case $sym in SB) tick=0.01;; KC) tick=0.05;; CT) tick=0.01;; J6) tick=0.00005;; esac
  specs=""
  for t in 1 2 5 10 20 50; do
    floor=$(awk "BEGIN{printf \"%.10g\", $tick*$t}")
    for dev in 0,0 0.5,2 1,4; do specs="$specs $floor:$dev:t${t}_d$(echo $dev | tr , -)"; done
  done
  $RUBY $GEM/bin/lines_export_all.rb $SER/$sym.csv $OUT/$sym $specs > $OUT/$sym.export.log 2>&1 || { echo "$sym export" >> $OUT/errors; return; }
  for d in $OUT/$sym/t*_d*/; do
    floor=$(awk "BEGIN{printf \"%.10g\", $tick*$(basename $d | sed 's/^t\([0-9]*\)_.*/\1/')}")
    $RUBY $GEM/bin/lines_merge.rb $SER/$sym.csv $floor $d $sym > $d/merge.log 2>&1 && rm -f $d/lines_part_0.json || echo "$sym $(basename $d) merge" >> $OUT/errors
  done
  echo $sym >> $OUT/done
}
# xargs calls this script again per market (sh has no export -f, and $(jobs -p) is empty in a subshell)
[ "$1" = one ] && { one "$2"; exit 0; }
: > $OUT/done
echo $MARKETS | tr ' ' '\n' | xargs -n1 -P $JOBS sh $0 one
echo "FERTIG $(wc -l < $OUT/done) Märkte" >> $OUT/done
