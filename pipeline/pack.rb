# Packs the results of one market for the chart:
#   market_<S>.json     bars (adjusted), rolls with adjustment factor, contract data, meta
#   v2/lines_<S>_<dev>.txt   per-tolerance format: line 1 = JSON header {v, tols, n}, then one line per tolerance
#                            (base64 of gzipped JSON {n, l}) in header order, so one tolerance decodes on its own;
#                            slope in ticks per day with 3 decimals (error < 1 tick over 1250 days; keeps a version under 256 MB)
#   lines_<S>_<dev>.txt      old format (base64 of gzipped JSON of all tolerances), kept until the chart reads v2
# Usage: ruby pack.rb <SYM> <dest>
require "csv"; require "json"; require "zlib"; require "base64"; require "fileutils"
OUT = ENV.fetch("OUT", "/tmp/swaptest/all"); SER = ENV.fetch("SER", "/var/cotcube/swaplines/series"); BARDATA = ENV.fetch("BARDATA", "/var/cotcube/bardata/daily")
TICK_FIX = { "SB" => 0.01, "KC" => 0.05, "CT" => 0.01, "J6" => 0.00005 }
CAT_DE = { "currencies" => "Währungen", "energies" => "Energie", "grains" => "Getreide", "indices" => "Indizes",
           "interest" => "Zinsen", "meats" => "Fleisch", "metals" => "Metalle", "softs" => "Softs" }
TOLS = [1, 2, 5, 10, 20, 50]
use = CSV.read("#{SER}/../usability.csv", headers: true).to_h { |r| [r["symbol"], r] }
symbols = CSV.read(ENV.fetch("SYMBOLS", "/usr/local/etc/cotcube/symbols.csv")).to_h { |r| [r[1], r] }
contracts = JSON.parse(File.read(File.join(__dir__, "contracts.json")))
sig = ->(x, n) { x.zero? ? 0.0 : x.round(n - 1 - Math.log10(x.abs).floor) }

sym = ARGV[0]; dest = ARGV[1]
FileUtils.mkdir_p("#{dest}/v2")
tick = TICK_FIX[sym] || use[sym]["ticksize"].to_f
tick_value = symbols[sym][7].to_f
dec = [[-Math.log10(tick).floor + 1, 0].max, 8].min
rows = CSV.read("#{SER}/#{sym}.csv", headers: true)

# raw close of the contract the series held that day -> adjustment factor per roll segment (median of adj/raw)
raw = {}
CSV.foreach("#{BARDATA}/#{symbols[sym][0]}/continuous.csv") { |c, d, _o, _h, _l, cl| raw[[c, d]] = cl.to_f }
segments = rows.slice_when { |a, b| a["contract"] != b["contract"] }.to_a
rolls = segments.each_with_index.map do |seg, k|
  ratios = seg.filter_map { |r| rc = raw[[r["contract"], r["date"]]]; r["close"].to_f / rc if rc && rc > 0 }.sort
  warn "#{sym} #{seg[0]["contract"]} #{seg[0]["date"]}: keine Rohkurse" if ratios.empty?
  factor = ratios.empty? ? nil : sig.(ratios[ratios.size / 2], 10)
  [seg[0]["date"], k.zero? ? nil : segments[k - 1][0]["contract"], seg[0]["contract"], factor]
end
# segments without raw prices take the factor of the previous segment (marked by the warning above)
rolls.each_with_index { |r, k| r[3] ||= k.zero? ? rolls.find { |x| x[3] }&.dig(3) : rolls[k - 1][3] }

bars = rows.map { |r| [r["date"], *%w[open high low close].map { |c| r[c].to_f.round(dec) }] }
c = contracts[sym] || { "small" => [], "margin_pct" => nil }
# name from symbols.csv; contracts.json fills gaps (E6 has no name there)
name = symbols[sym][13].to_s.strip.empty? ? c["name"].to_s : symbols[sym][13].to_s.split.map(&:capitalize).join(" ")
meta = { sym: sym, name: name, cat: CAT_DE[use[sym]["type"]],
         tick: tick, dec: dec, tick_value: tick_value, multiplier: sig.(tick_value / tick, 10),
         small: c["small"], margin_pct: c["margin_pct"], verdict: use[sym]["verdict"], from: bars.first[0], to: bars.last[0] }
File.write("#{dest}/market_#{sym}.json", JSON.generate(meta.merge(bars: bars, rolls: rolls)))

%w[0-0 0.5-2 1-4].each do |dev|
  out = {}
  TOLS.each do |t|
    f = "#{OUT}/#{sym}/t#{t}_d#{dev}/viz.json"
    next unless File.exist?(f)
    j = JSON.parse(File.read(f))
    # compact: [side+dir, touches as first index + deltas, slope in ticks per day, break - last touch]; last touch = detection day, anchor = bar high/low there
    out[t] = { n: j["lines"].size, l: j["lines"].map { |l| tt = l["t"]; [l["s"] + l["d"], [tt[0]] + tt.each_cons(2).map { |a, b| b - a }, (l["m"] / tick).round(3), l["b"] && l["b"] - tt.last] } }
  end
  File.write("#{dest}/lines_#{sym}_#{dev}.txt", Base64.strict_encode64(Zlib.gzip(JSON.generate(out), level: 9)))
  header = { v: 2, tols: out.keys, n: out.transform_values { |s| s[:n] } }
  body = out.values.map { |s| Base64.strict_encode64(Zlib.gzip(JSON.generate(s), level: 9)) }
  File.write("#{dest}/v2/lines_#{sym}_#{dev}.txt", ([JSON.generate(header)] + body).join("\n") + "\n")
end
puts JSON.generate(meta)
# index of all packed markets for the dropdown
idx = Dir["#{dest}/market_*.json"].map { |f| JSON.parse(File.read(f)).slice("sym", "name", "cat", "verdict", "from", "to") }
File.write("#{dest}/markets.json", JSON.generate(idx.sort_by { |m| [m["cat"], m["name"]] }))
