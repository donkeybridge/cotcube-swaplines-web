# COT net signals (legacy, commercials score) for 26/55/156 weeks straight from cftcsource, up to the latest report.
# Same format as cot_net.json: { sym => { lb => [[report_date (Tuesday), net], ...] } }, only |net| >= 10.
require_relative "/home/pepe/GEMS/cotcube-cftcsource/lib/cotcube-cftcsource"
require "json"
require "fileutils"
CS = Cotcube::CftcSource
dest = ARGV[0] || "/tmp/cot_net_new.json"
# cftcsource takes its saved series for 5 days, also after a new report: make them look old, then it computes them anew
FileUtils.touch(Dir['/var/cotcube/cftc/series/*/legacy_com_cftcsource_{26,55,156}.csv'], mtime: Time.at(0))
out = {}
syms = YAML.safe_load(File.read("/usr/local/etc/cotcube/cftc_exports.yml")).values.flat_map(&:keys).uniq
syms.each do |sym|
  [26, 55, 156].each do |lb|
    lines = begin
      CS.signals(symbol: sym, report: :legacy, lookback: lb, count: 100_000, human: false, quiet: true)
    rescue StandardError => e
      warn "#{sym} #{lb}: #{e.class} #{e.message[0, 80]}"; next
    end
    rows = []
    lines.each_slice(5) do |week|
      _, mon, _long, net, = week.first.split(",")
      rep = Date.parse(mon) - 6
      rows << [rep.to_s, net.to_i] if net.to_i.abs >= 10 && rep >= Date.new(2001, 1, 1)
    end
    (out[sym] ||= {})[lb.to_s] = rows.sort
  end
  warn "#{sym}: #{out[sym].transform_values(&:size)}"
end
File.write(dest, JSON.generate(out))
warn "fertig -> #{dest}"
