# frozen_string_literal: true

# Builds cot_net.json for the chart from the COT backtest table (backtest_all.rb output):
# per symbol and lookback the weeks with |net| >= 10 as [report_date (Tuesday), score].
# 156 weeks is added afterwards by cot_net156.rb (needs cftcsource, run as pepe).
# Usage: ruby make_cot_net.rb [/tmp/cot_backtest_all.csv] [pub/cot_net.json]
require 'csv'
require 'json'

src, dest = ARGV[0] || '/tmp/cot_backtest_all.csv', ARGV[1] || '/tmp/swaptest/all/pub/cot_net.json'
out = Hash.new { |h, k| h[k] = { 26 => [], 55 => [] } }
CSV.foreach(src, headers: true) do |r|
  n = r['net'].to_i
  out[r['symbol']][r['lb'].to_i] << [r['report_date'], n] if n.abs >= 10
end
File.write(dest, JSON.generate(out))
