# Long entry at swapline break, exit Stab für Stab: stop under the low of the previous bar, inside bars are skipped.
require "csv"
bars = CSV.read("/var/cotcube/swaplines/series/GC.csv", headers: true).map { |r| [r["date"], r["open"].to_f, r["high"].to_f, r["low"].to_f, r["close"].to_f] }
i = bars.index { |b| b[0] >= ARGV[0] }; entry = [bars[i][1], ARGV[1].to_f].max
ref = i - 1; stop = bars[ref][3]
puts "Einstieg #{bars[i][0]} zu #{entry.round(2)}, Stop unter Vortagestief #{stop.round(2)}"
j = i; exit_px = nil
loop do
  # after the close of bar j: move the stop under bar j unless it is an inside bar of the reference bar
  inside = bars[j][2] <= bars[ref][2] && bars[j][3] >= bars[ref][3]
  if j > i - 1 && !inside
    ref = j
    if bars[j][3] > stop then stop = bars[j][3]; puts "  nach #{bars[j][0]}: Stop #{stop.round(2)}" end
  elsif inside then puts "  #{bars[j][0]} Innenstab, Stop bleibt" end
  j += 1
  o, l = bars[j][1], bars[j][3]
  if l <= stop then exit_px = o < stop ? o : stop; break end
end
pnl = exit_px - entry
puts "Ausstieg #{bars[j][0]} zu #{exit_px.round(2)} nach #{j - i} Handelstagen: #{pnl.round(2)} $ = #{(pnl / 0.1).round} Ticks"
