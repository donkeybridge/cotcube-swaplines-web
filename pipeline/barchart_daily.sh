#!/bin/sh
# Daily Barchart feed (cron, Tue–Sat early morning): fetch the finished bars of the last trading days as user claude,
# import into bardata as pepe (owner of /var/cotcube/bardata). Files and log in $DIR, gz files kept for 30 days.
# Then daily.sh builds lines and page from them.
HERE=$(cd $(dirname $0) && pwd)
DIR=${DIR:-$HOME/barchart}
mkdir -p $DIR/daily && cd $DIR
F=$DIR/daily/barchart_$(date +%Y%m%d).csv.gz
log() { echo "$(date '+%F %T') $*" >> $DIR/daily.log; }
log "Abruf"
/usr/local/bin/python3.13 -I $HERE/barchart_daily.py $F >> $DIR/daily.log 2>&1 || { log "FEHLER beim Abruf"; exit 1; }
sudo -u pepe /usr/local/bin/ruby33 $HERE/import_barchart.rb --write $F >> $DIR/daily.log 2>&1 || { log "FEHLER beim Import"; exit 1; }
log "fertig"
find $DIR/daily -name 'barchart_*.csv.gz' -mtime +30 -delete
exec sh $HERE/daily.sh # events, lines, page, COT
