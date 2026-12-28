#!/bin/sh
# All markets with Core.scan: per market the tolerance steps from contracts.json ("tol": lin in ticks, log in percent),
# deviation −0.5/+2 only; one export per market for all its configs, then one merge per config. Config dirs:
# lin_t<ticks> (lines on prices) and log_p<percent> (lines on ln prices). Markets run in parallel (JOBS).
# Excluded: GE BJ R6 DL (illiquid / flapping) and LS (contract discontinued).
# env: SER (series dir), OUT (results), GEM (cotcube-swaplines checkout with built ext), RUBY, JOBS
RUBY=${RUBY:-/usr/home/pepe/.rvm/rubies/ruby-3.2.2/bin/ruby}
GEM=${GEM:-$HOME/swaplines-gem}
SER=${SER:-/var/cotcube/swaplines_v3/series}
OUT=${OUT:-/tmp/swaptest/all_v3}
JOBS=${JOBS:-1}
HERE=$(cd $(dirname $0) && pwd)
export RUBY GEM SER OUT
mkdir -p $OUT
MARKETS=$(awk -F, 'NR>1 && $1!~/^(GE|BJ|R6|DL|LS)$/ {print $2","$1","$7}' $SER/../usability.csv | sort | cut -d, -f2,3)
# one line per config: <dir> <floor> <space>; floor = ticks × tick size (lin) or ln(1 + percent / 100) (log)
configs() {
  $RUBY -rjson -e '
    sym, tick = ARGV[0], ARGV[1].to_f
    t = JSON.parse(File.read(ARGV[2])).dig(sym, "tol") or abort "#{sym}: keine Toleranzstufen in contracts.json"
    t["lin"].each { |n| puts format("lin_t%d %.10g lin", n, tick * n) }
    t["log"].each { |p| puts format("log_p%s %.10g log", p, Math.log(1 + p / 100.0)) }' "$@"
}
one() {
  sym=${1%%,*}; tick=${1##*,}
  case $sym in SB) tick=0.01;; KC) tick=0.05;; CT) tick=0.01;; J6) tick=0.00005;; esac
  cfg=$(configs $sym $tick $HERE/contracts.json) || { echo "$sym tol" >> $OUT/errors; return; }
  specs=$(echo "$cfg" | awk '{ printf " %s:0.5,2:%s%s", $2, $1, ($3 == "log" ? ":log" : "") }')
  $RUBY $GEM/bin/lines_export_all.rb $SER/$sym.csv $OUT/$sym $specs > $OUT/$sym.export.log 2>&1 || { echo "$sym export" >> $OUT/errors; return; }
  echo "$cfg" | while read dir floor space; do
    d=$OUT/$sym/$dir
    $RUBY $GEM/bin/lines_merge.rb $SER/$sym.csv $floor $d $sym $space > $d/merge.log 2>&1 && rm -f $d/lines_part_0.json || echo "$sym $dir merge" >> $OUT/errors
  done
  echo $sym >> $OUT/done
}
# xargs calls this script again per market (sh has no export -f, and $(jobs -p) is empty in a subshell)
[ "$1" = one ] && { one "$2"; exit 0; }
: > $OUT/done
echo $MARKETS | tr ' ' '\n' | xargs -n1 -P $JOBS sh $0 one
echo "FERTIG $(wc -l < $OUT/done) Märkte" >> $OUT/done
