# COT net signals (legacy, commercials score) with 156-week lookback, merged into the chart file next to 26/55.
require_relative "/home/pepe/GEMS/cotcube-cftcsource/lib/cotcube-cftcsource"
require "json"
CS = Cotcube::CftcSource
file = "/tmp/swaptest/all/pub/cot_net.json"
out = JSON.parse(File.read(file))
syms = YAML.safe_load(File.read("/usr/local/etc/cotcube/cftc_exports.yml")).values.flat_map(&:keys).uniq
syms.each do |sym|
  lines = begin
    CS.signals(symbol: sym, report: :legacy, lookback: 156, count: 100_000, human: false, quiet: true)
  rescue StandardError => e
    warn "#{sym}: #{e.class} #{e.message[0, 80]}"; next
  end
  rows = []
  lines.each_slice(5) do |week|
    _, mon, _long, net, = week.first.split(",")
    rep = Date.parse(mon) - 6
    rows << [rep.to_s, net.to_i] if net.to_i.abs >= 10 && rep >= Date.new(2001, 1, 1)
  end
  (out[sym] ||= {})["156"] = rows
  File.write(file, JSON.generate(out)) # save after every market
  warn "#{sym}: #{rows.size}"
end
File.write(file, JSON.generate(out))
