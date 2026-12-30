# COT download for the given years: fetch + distribute of cotcube-cftcsource, only new weeks are appended. Run as pepe.
require_relative '/home/pepe/GEMS/cotcube-cftcsource/lib/cotcube-cftcsource'
ARGV.map(&:to_i).each do |year|
  Cotcube::CftcSource.fetch(year: year)
  Cotcube::CftcSource.distribute(year: year, quiet: true)
end
