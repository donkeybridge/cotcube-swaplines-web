#!/bin/sh
HERE=$(cd $(dirname $0) && pwd)
# packs every market whose 18 runs are complete
cd ${OUT:-/tmp/swaptest/all}
for d in */; do s=${d%/}; [ $(ls $s/t*/viz.json 2>/dev/null | wc -l) -eq 18 ] || continue; [ pub/market_$s.json -nt $s/t50_d1-4/viz.json ] && continue
  ${RUBY:-/usr/home/pepe/.rvm/rubies/ruby-3.2.2/bin/ruby} $HERE/pack.rb $s pub > /dev/null && echo $s; done
