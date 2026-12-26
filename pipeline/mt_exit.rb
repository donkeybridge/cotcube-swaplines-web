# Long entry at a given price/day (swapline break), Markttechnik/Voigt trailing exit as in /tmp/mt_all.rb.
require "csv"; require "date"
src = File.read("/tmp/mt_all.rb"); eval(src[/def swing.*?\nend\n/m])
bars = CSV.read("/var/cotcube/swaplines/series/GC.csv", headers: true).map { |r| [r["date"], r["open"].to_f, r["high"].to_f, r["low"].to_f, r["close"].to_f] }
i = bars.index { |b| b[0] >= ARGV[0] }; level = ARGV[1].to_f
entry = [bars[i][1], level].max
k = (i - 3).downto(2).find { |m| swing(bars, m, 1) }
stop = bars[k][3]
puts "Einstieg #{bars[i][0]} zu #{entry.round(2)} (Open #{bars[i][1]}), Anfangsstop = letztes Swing-Tief #{bars[k][0]} #{stop.round(2)}, Risiko #{(entry - stop).round(2)}"
ext = bars[i][2]; corr = nil; exit_px = nil; j = i + 1
while j < bars.size
  _, o, h, l, = bars[j]
  if l <= stop then exit_px = o < stop ? o : stop; break end
  if h > ext
    if corr && corr > stop then stop = corr; puts "  #{bars[j][0]} neues Hoch #{h.round(1)}, Stop nach #{stop.round(2)}" end
    corr = nil; ext = h
  else corr = l if corr.nil? || l < corr end
  j += 1
end
pnl = exit_px - entry
puts "Ausstieg #{bars[j][0]} zu #{exit_px.round(2)} nach #{j - i} Handelstagen (Hoch im Trade #{ext.round(1)})"
puts "Ergebnis #{pnl.round(2)} $ = #{(pnl / 0.1).round} Ticks, R = #{(pnl / (entry - stop)).round(2)}"
