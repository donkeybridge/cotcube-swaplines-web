# Test fixture: raw contract closes from bardata for some days per market (every n-th bar plus each roll day),
# to check that adjusted close / factor gives back the price the contract really had.
# Usage: ruby make_raw_samples.rb out.json GC NG M6
require "csv"; require "json"
SER = "/var/cotcube/swaplines/series"; BARDATA = "/var/cotcube/bardata/daily"
symbols = CSV.read("/usr/local/etc/cotcube/symbols.csv").to_h { |r| [r[1], r] }
out = {}
ARGV[1..].each do |sym|
  raw = {}
  CSV.foreach("#{BARDATA}/#{symbols[sym][0]}/continuous.csv") { |c, d, _o, _h, _l, cl| raw[[c, d]] = cl.to_f }
  rows = CSV.read("#{SER}/#{sym}.csv", headers: true)
  pick = rows.each_with_index.select { |r, i| (i % 150).zero? || (i.positive? && rows[i - 1]["contract"] != r["contract"] && i % 3 == 0) }
  out[sym] = pick.filter_map { |r, _| rc = raw[[r["contract"], r["date"]]]; [r["date"], r["contract"], rc] if rc }
end
File.write(ARGV[0], JSON.generate(out))
