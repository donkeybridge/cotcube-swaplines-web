#!/bin/sh
# All markets x tolerances (in ticks) x deviations, full history, 7 parts in parallel per run.
# Excluded (user decision): GE, BJ, R6, DL (illiquid / roll flapping, dairy).
RUBY=/usr/home/pepe/.rvm/rubies/ruby-3.2.2/bin/ruby
REPO=/tmp/swaptest/cotcube-swaplines
SER=/var/cotcube/swaplines/series
OUT=/tmp/swaptest/all
TICKS="1 2 5 10 20 50"
DEVS="0,0 0.5,2 1,4"
MARKETS="A6,5.0e-05 B6,0.0001 D6,5.0e-05 E6,5.0e-05 J6,5.0e-07 M6,1.0e-05 N6,0.0001 S6,0.0001 T6,2.5e-05"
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
      echo "$done_n $total $sym ${t}T dev $dev" > $OUT/status_fix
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
echo "$done_n $total FERTIG" > $OUT/status_fix
