# Packs the results of one market for the chart: market_<S>.json (bars, rolls, meta) and
# lines_<S>_<dev>.txt (base64 of gzipped JSON, all tolerances of one deviation).
require "csv"; require "json"; require "zlib"; require "base64"
OUT = "/tmp/swaptest/all"; SER = "/var/cotcube/swaplines/series"
TICK_FIX = { "SB" => 0.01, "KC" => 0.05, "CT" => 0.01, "J6" => 0.00005 }
CAT_DE = { "currencies" => "Währungen", "energies" => "Energie", "grains" => "Getreide", "indices" => "Indizes",
           "interest" => "Zinsen", "meats" => "Fleisch", "metals" => "Metalle", "softs" => "Softs" }
use = CSV.read("#{SER}/../usability.csv", headers: true).to_h { |r| [r["symbol"], r] }
names = CSV.read("/usr/local/etc/cotcube/symbols.csv").to_h { |r| [r[1], r[13]] }
sym = ARGV[0]; dest = ARGV[1]
tick = TICK_FIX[sym] || use[sym]["ticksize"].to_f
dec = [[-Math.log10(tick).floor + 1, 0].max, 8].min
rows = CSV.read("#{SER}/#{sym}.csv", headers: true)
rolls = [[rows[0]["date"], nil, rows[0]["contract"]]]
rows.each_cons(2) { |a, b| rolls << [b["date"], a["contract"], b["contract"]] if a["contract"] != b["contract"] }
bars = rows.map { |r| [r["date"], *%w[open high low close].map { |c| r[c].to_f.round(dec) }] }
meta = { sym: sym, name: names[sym].to_s.split.map(&:capitalize).join(" "), cat: CAT_DE[use[sym]["type"]], tick: tick, dec: dec, verdict: use[sym]["verdict"],
         from: bars.first[0], to: bars.last[0] }
File.write("#{dest}/market_#{sym}.json", JSON.generate(meta.merge(bars: bars, rolls: rolls)))
%w[0-0 0.5-2 1-4].each do |dev|
  out = {}
  [1, 2, 5, 10, 20, 50].each do |t|
    f = "#{OUT}/#{sym}/t#{t}_d#{dev}/viz.json"
    next unless File.exist?(f)
    j = JSON.parse(File.read(f))
    # compact: [side+dir, touches as first index + deltas, slope in ticks per day, break - last touch]; last touch = detection day, anchor = bar high/low there
    out[t] = { n: j["lines"].size, l: j["lines"].map { |l| tt = l["t"]; [l["s"] + l["d"], [tt[0]] + tt.each_cons(2).map { |a, b| b - a }, (l["m"] / tick).round(4), l["b"] && l["b"] - tt.last] } }
  end
  File.write("#{dest}/lines_#{sym}_#{dev}.txt", Base64.strict_encode64(Zlib.gzip(JSON.generate(out), level: 9)))
end
puts JSON.generate(meta)
# index of all packed markets for the dropdown
idx = Dir["#{dest}/market_*.json"].map { |f| JSON.parse(File.read(f)).slice("sym", "name", "cat", "verdict", "from", "to") }
File.write("#{dest}/markets.json", JSON.generate(idx.sort_by { |m| [m["cat"], m["name"]] }))
