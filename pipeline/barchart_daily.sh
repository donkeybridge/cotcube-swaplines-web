#!/bin/sh
# End of day, as user claude (cron, times in Berlin):
#   early      Mo-Fr 20:45  grains, meats, softs: their session is over, today's candle is there
#   eod        Di-Sa  0:05  all markets, the day that has just ended; plus events and COT
#   nachlauf   Di-Sa  6:15  fetches everything once more: final volume and open interest, corrected or missing candles;
#                           lines and page only if a price changed or something failed at night (default)
# Prices go into bardata as pepe (owner of /var/cotcube/bardata). What still has to be done is kept as a file in $OFFEN, so
# a later run catches up on whatever an earlier one missed. Log: $DIR/daily.log, fetched files are kept for 30 days.
# Usage: barchart_daily.sh [early|eod|nachlauf]
set -u
export PATH=/usr/local/bin:/usr/bin:/bin:/usr/local/sbin:/usr/sbin:/sbin
P=$(cd "$(dirname "$0")" && pwd); W=${1:-nachlauf}; DIR=${DIR:-$HOME/barchart}; D=${DATEN:-$HOME/swapdata}; OFFEN=$D/offen; LOG=$DIR/daily.log
EARLY="ZC ZS ZW KE ZL ZM CC CT KC SB OJ HE LE GF"
case $W in early) A="--heute $EARLY";; eod|nachlauf) A=;; *) echo "early, eod oder nachlauf"; exit 2;; esac
[ $W = early ] && [ "$(TZ=America/Chicago date +%H%M)" -lt 1335 ] && { echo "zu früh: die Agrarmärkte handeln noch"; exit 2; }
mkdir -p "$DIR/daily" "$OFFEN"
log() { echo "$(date '+%F %T') $W: $*" >> "$LOG"; }
exec 8>"$D/daily.lock"; lockf -s -t 3600 8 || { log "FEHLER: ein anderer Lauf ist seit einer Stunde nicht fertig"; exit 1; }
RC=0

log "Kurse"; F=$DIR/daily/barchart_$(date +%Y%m%d)_$W.csv.gz; T=$(mktemp)
if /usr/local/bin/python3.13 -I "$P/barchart_daily.py" "$F" $A >> "$LOG" 2>&1 &&
   sudo -u pepe /usr/local/bin/ruby33 "$P/import_barchart.rb" --write --refresh "$F" > "$T" 2>&1; then
  grep -vE '^[A-Z0-9]{2,3} .* ok$' "$T" >> "$LOG"
  grep -q '^KERZEN neu 0 korrigiert 0$' "$T" || touch "$OFFEN/linien"
else tail -5 "$T" >> "$LOG"; log "FEHLER Kurse"; RC=1; fi
rm -f "$T"

[ $W = eod ] && touch "$OFFEN/termine"
if [ -e "$OFFEN/termine" ] && [ $W != early ]; then
  log "Termine"; if sh "$P/events_update.sh" >> "$LOG" 2>&1; then rm "$OFFEN/termine"; touch "$OFFEN/seite"; else log "FEHLER Termine: es bleiben die alten"; RC=1; fi
fi
if [ -e "$OFFEN/linien" ]; then
  log "Linien"; if sh "$P/rebuild_daily.sh" >> "$LOG" 2>&1; then rm "$OFFEN/linien"; touch "$OFFEN/seite"; else log "FEHLER Linien: die Seite bleibt, wie sie war"; RC=1; fi
fi
page() { [ -e "$OFFEN/seite" ] || return 0; if sh "$P/site.sh" >> "$LOG" 2>&1; then rm "$OFFEN/seite"; else log "FEHLER Seite: sie bleibt, wie sie war"; RC=1; fi; }
page
if [ $W != early ]; then
  log "COT"; sh "$P/cot_update.sh" >> "$LOG" 2>&1
  case $? in 0) touch "$OFFEN/seite"; page;; 3) ;; *) log "FEHLER COT: es bleibt der alte Stand"; RC=1;; esac
fi
log "fertig$([ $RC = 0 ] || echo ', mit Fehlern')"
find "$DIR/daily" -name 'barchart_*.csv.gz' -mtime +30 -delete
exit $RC
