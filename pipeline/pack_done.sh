#!/bin/sh
HERE=$(cd $(dirname $0) && pwd)
# packs every market whose runs are complete (one viz.json per tolerance step of contracts.json, lin and log)
cd ${OUT:-/tmp/swaptest/all}
for d in */; do s=${d%/}; [ "$s" = pub ] && continue
  want=$(${RUBY:-ruby} -rjson -e 't = JSON.parse(File.read(ARGV[0])).dig(ARGV[1], "tol") || {}; puts (t["lin"] || []).size + (t["log"] || []).size' $HERE/contracts.json $s)
  [ "$want" -gt 0 ] && [ $(ls $s/*/viz.json 2>/dev/null | wc -l) -eq $want ] || continue
  ${RUBY:-/usr/home/pepe/.rvm/rubies/ruby-3.2.2/bin/ruby} $HERE/pack.rb $s pub > /dev/null && echo $s; done
