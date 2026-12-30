#!/bin/sh
# End of day: everything after the price import (called by barchart_daily.sh, cron Tue-Sat 6:15), as user claude.
#   events of the day -> lines with the new closes -> page; then COT, and the page once more if there is a new report.
# Prices are the only thing that must work: without fresh events or COT the page keeps the old ones. Log: $LOG.
# Usage: sh pipeline/daily.sh
set -u
export PATH=/usr/local/bin:/usr/bin:/bin:/usr/local/sbin:/usr/sbin:/sbin
P=$(cd "$(dirname "$0")" && pwd); D=${DATEN:-$HOME/swapdata}; LOG=${LOG:-$HOME/barchart/daily.log}
log() { echo "$(date '+%F %T') $*" >> "$LOG"; }
exec 8>"$D/daily.lock"; lockf -s -t 0 8 || { log "Tageslauf läuft schon"; exit 1; }

log "Termine"; sh "$P/events_update.sh" >> "$LOG" 2>&1 || log "FEHLER Termine: es bleiben die alten"
log "Linien"; sh "$P/rebuild_daily.sh" >> "$LOG" 2>&1 || { log "FEHLER Linien: die Seite bleibt, wie sie war"; exit 1; }
sh "$P/site.sh" >> "$LOG" 2>&1 || { log "FEHLER Seite: sie bleibt, wie sie war"; exit 1; }
log "COT"; sh "$P/cot_update.sh" >> "$LOG" 2>&1
case $? in
  0) sh "$P/site.sh" >> "$LOG" 2>&1 || { log "FEHLER Seite nach COT"; exit 1; };;
  3) ;; # no new report
  *) log "FEHLER COT: es bleibt der alte Stand";;
esac
log "Tageslauf fertig"
