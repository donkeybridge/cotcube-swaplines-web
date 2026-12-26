# Variants of bar-by-bar exits for a long entry. mode: touch | close (exit next open after a close below the stop) | n2 (stop under the lowest low of the last 2 bars)
require "csv"
bars = CSV.read("/var/cotcube/swaplines/series/#{ENV.fetch("SYM", "GC")}.csv", headers: true).map { |r| [r["date"], r["open"].to_f, r["high"].to_f, r["low"].to_f, r["close"].to_f] }
i = bars.index { |b| b[0] >= ARGV[0] }; entry = [bars[i][1], ARGV[1].to_f].max
%w[touch close n2].each do |mode|
  ref = i - 1; stop = bars[ref][3]; j = i; px = nil
  loop do
    inside = bars[j][2] <= bars[ref][2] && bars[j][3] >= bars[ref][3]
    unless inside
      ref = j
      cand = mode == "n2" ? [bars[j][3], bars[j - 1][3]].min : bars[j][3]
      stop = cand if cand > stop
    end
    if mode == "close" && bars[j][4] < stop && j > i then px = bars[j + 1][1]; j += 1; break end
    j += 1
    if mode != "close" && bars[j][3] <= stop then px = [bars[j][1], stop].min; break end
  end
  pnl = px - entry
  puts "#{mode.ljust(6)} Ausstieg #{bars[j][0]} zu #{px.round(1)}: #{(pnl / 0.1).round} Ticks"
end
