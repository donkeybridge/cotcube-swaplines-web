require "csv"; require "date"
src = File.read("/tmp/mt_all.rb")
eval(src[/def swing.*?\nend\n/m]); eval(src[/def first_idx.*?\nend\n/m])
rows = CSV.read("/var/cotcube/swaplines/series/GC.csv", headers: true)
bars = rows.map { |r| [Date.parse(r["date"]), r["open"].to_f, r["high"].to_f, r["low"].to_f, r["close"].to_f] }
dates = bars.map(&:first)
day = Date.parse(ARGV[0]); dir = ARGV[1].to_i
i0 = first_idx(dates, day)
fav_col = dir.positive? ? 2 : 3; adv_col = dir.positive? ? 3 : 2
better = ->(a, b) { dir.positive? ? a > b : a < b }
i = entry = stop = k2 = nil
(i0...[i0 + (ARGV[2] || 10).to_i, bars.size].min).each do |j|
  k = (j - 3).downto([j - 60, 2].max).find { |m| swing(bars, m, -dir) && (m + 1...j).all? { |q| better.(bars[m][fav_col], bars[q][fav_col]) } }
  next if k.nil?
  p2 = bars[k][fav_col]
  next unless better.(bars[j][fav_col], p2)
  i = j; k2 = k
  entry = dir.positive? ? [bars[j][1], p2].max : [bars[j][1], p2].min
  stop = bars[(k + 1)...j].map { |b| b[adv_col] }.send(dir.positive? ? :min : :max)
  break
end
abort "kein Einstieg binnen 10 Tagen" unless i
puts "Punkt 2: #{bars[k2][0]} #{bars[k2][fav_col]}"
puts "Einstieg: #{bars[i][0]} zu #{entry.round(2)}, Anfangsstop #{stop.round(2)} (Risiko #{(entry - stop).abs.round(2)})"
ext = bars[i][fav_col]; corr = nil; exit_px = nil; j = i + 1
while j < bars.size
  _, o, h, l, = bars[j]
  if dir.positive? && l <= stop then exit_px = o < stop ? o : stop; break
  elsif dir.negative? && h >= stop then exit_px = o > stop ? o : stop; break end
  fav = dir.positive? ? h : l; adv = dir.positive? ? l : h
  if better.(fav, ext)
    if corr && better.(corr, stop) then stop = corr; puts "  #{bars[j][0]} Stop nachgezogen auf #{stop.round(2)}" end
    corr = nil; ext = fav
  else corr = adv if corr.nil? || better.(corr, adv) end
  j += 1
end
pnl = dir * (exit_px - entry)
puts "Ausstieg: #{bars[j][0]} zu #{exit_px.round(2)} nach #{j - i} Handelstagen"
puts "Ergebnis: #{pnl.round(2)} $ = #{(pnl / 0.1).round} Ticks (#{(100 * pnl / entry).round(2)} %), R = #{(pnl / (entry - stop).abs).round(2)}"
