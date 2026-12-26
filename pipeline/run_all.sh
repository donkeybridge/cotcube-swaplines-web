#!/bin/sh
# All markets x tolerances (in ticks) x deviations, full history, 7 parts in parallel per run.
# Excluded (user decision): GE, BJ, R6, DL (illiquid / roll flapping, dairy).
RUBY=/usr/home/pepe/.rvm/rubies/ruby-3.2.2/bin/ruby
REPO=/tmp/swaptest/cotcube-swaplines
SER=${SER:-/var/cotcube/swaplines/series}
OUT=${OUT:-/tmp/swaptest/all}
TICKS="1 2 5 10 20 50"
DEVS="0,0 0.5,2 1,4"
MARKETS=$(awk -F, "NR>1 && \$1!~/^(GE|BJ|R6|DL)\$/ {print \$2\",\"\$1\",\"\$7}" $SER/../usability.csv | sort | cut -d, -f2,3 | awk '/^GC,/{print; next} {r=r $0 "\n"} END{printf "%s", r}')
total=$(( $(echo "$MARKETS" | wc -l) * 18 )); done_n=0
for mt in $MARKETS; do
  sym=${mt%%,*}; tick=${mt##*,}
  case $sym in SB) tick=0.01;; KC) tick=0.05;; CT) tick=0.01;; J6) tick=0.00005;; esac
  for t in $TICKS; do
    floor=$(awk "BEGIN{printf \"%.10g\", $tick*$t}")
    for dev in $DEVS; do
      d=$OUT/$sym/t${t}_d$(echo $dev | tr , -)
      if [ -f $d/viz.json ]; then done_n=$((done_n+1)); continue; fi
      mkdir -p $d
      echo "$done_n $total $sym ${t}T dev $dev" > $OUT/status
      for p in 0 1 2 3 4 5 6; do
        PART=$p PARTS=7 DEVIATION=$dev $RUBY $REPO/bin/lines_export.rb $SER/$sym.csv $floor $d > $d/log_$p 2>&1 &
      done
      wait
      if cat $d/log_* | grep -q .; then echo "$sym ${t}T $dev" >> $OUT/errors; continue; fi
      $RUBY $REPO/bin/lines_merge.rb $SER/$sym.csv $floor $d $sym > $d/merge.log 2>&1 && rm -f $d/lines_part_* $d/progress_* $d/log_*
      done_n=$((done_n+1))
    done
  done
done
echo "$done_n $total FERTIG" > $OUT/status
