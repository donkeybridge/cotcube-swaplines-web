#!/bin/sh
# Rebuild with price data up to date and Core.scan: series -> swaplines_v3, runs -> all_v3, pack -> all_v3/pub
P=${P:-$HOME/swaplines-web/pipeline}
R=${RUBY:-/usr/home/pepe/.rvm/rubies/ruby-3.2.2/bin/ruby}
V3=${V3:-/var/cotcube/swaplines_v3}
export SER=$V3/series OUT=${OUT:-/tmp/swaptest/all_v3} RUBY=$R
mkdir -p $OUT
st() { echo "$(date '+%H:%M') $*" >> $OUT/rebuild.log; }
st "1/3 Reihen bauen"
OUT=$V3 $R $P/build_series.rb 2>> $OUT/build.log || { st "FEHLER beim Reihenbau"; exit 1; }
st "2/3 Gesamtlauf (scan)"
sh $P/run_scan.sh > $OUT/run.log 2>&1
[ -s $OUT/errors ] && { st "FEHLER im Gesamtlauf: $(head -3 $OUT/errors | tr '\n' ' ')"; exit 1; }
st "3/3 Packen"
mkdir -p $OUT/pub && sh $P/pack_done.sh > $OUT/pack.log 2>&1
st "FERTIG $(ls $OUT/pub/market_*.json | wc -l) Märkte gepackt"
