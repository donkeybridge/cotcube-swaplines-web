#!/bin/sh
# Full rebuild with fixed roll days: series -> swaplines_v2, all 792 runs -> all_v2, pack -> all_v2/pub
P=$HOME/swaplines-web/pipeline
R=/usr/home/pepe/.rvm/rubies/ruby-3.2.2/bin/ruby
export SER=/var/cotcube/swaplines_v2/series OUT=/tmp/swaptest/all_v2
mkdir -p $OUT
st() { echo "$(date '+%H:%M') $*" >> $OUT/rebuild.log; }
st "1/3 Reihen bauen"
OUT=/var/cotcube/swaplines_v2 $R $P/build_series.rb 2>> $OUT/build.log || { st "FEHLER beim Reihenbau"; exit 1; }
st "2/3 Gesamtlauf"
sh $P/run_all.sh > $OUT/run_all.log 2>&1
[ -s $OUT/errors ] && { st "FEHLER im Gesamtlauf: $(head -3 $OUT/errors | tr '\n' ' ')"; exit 1; }
st "3/3 Packen"
mkdir -p $OUT/pub && sh $P/pack_done.sh > $OUT/pack.log 2>&1
st "FERTIG $(ls $OUT/pub/market_*.json | wc -l) Märkte gepackt"
