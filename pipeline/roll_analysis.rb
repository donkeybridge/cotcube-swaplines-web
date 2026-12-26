# Typical roll day per market from history, as a proposal for contracts.json "roll": { cycle, offset }.
# For every roll the day the next contract takes over (5-day average volume above the held one) is measured in
# trading days relative to the last trading day of the month before the HELD contract's month (offset 0, about the
# first notice day for physically delivered futures; negative = earlier). cycle = contract months that were held
# in at least half of the years.
# Usage: ruby roll_analysis.rb [SYM ...] > roll_proposal.json
require "csv"; require "json"; require "date"
MONTHS = "FGHJKMNQUVXZ"
symbols = CSV.read("/usr/local/etc/cotcube/symbols.csv").to_h { |r| [r[1], r] }
wanted = ARGV.empty? ? %w[A6 B6 D6 E6 J6 M6 N6 S6 T6 DX ES NQ QR YM EW VI ZN ZT ZF TN ZL ZM ZS ZC ZW KE CC KC CT SB GC PL PA SI HE GF LE HG OJ LS CL HO NG RB GE R6 DL BJ] : ARGV
out = {}
wanted.each do |sym|
  file = "/var/cotcube/bardata/daily/#{symbols[sym][0]}/continuous.csv"
  vol = Hash.new { |h, k| h[k] = {} }
  CSV.foreach(file) { |c, d, _o, _h, _l, cl, v| vol[d][c] = v.to_i if cl.to_f > 0 }
  days = vol.keys.sort
  pos = days.each_with_index.to_h
  # contract code: <root><month letter><2-digit year>
  expiry_month = ->(c) { y = c[-2..].to_i; y += y < 70 ? 2000 : 1900; [y, MONTHS.index(c[-3]) + 1] }
  avg5 = ->(c, i) { r = days[[i - 4, 0].max..i].map { |d| vol[d][c].to_i }; r.sum / r.size.to_f }
  held = nil; offsets = Hash.new { |h, k| h[k] = [] }; years = Hash.new { |h, k| h[k] = [] }
  days.each_with_index do |d, i|
    best = vol[d].max_by { |c, v| avg5.(c, i) }&.first
    next unless best
    if held.nil? then held = best; next end
    next if best == held || (expiry_month.(best) <=> expiry_month.(held)) <= 0 # only roll forward
    y, m = expiry_month.(held)
    anchor_month = Date.new(y, m, 1) << 1
    last = days.rindex { |x| x.start_with?(anchor_month.strftime("%Y-%m")) }
    offsets[held[-3]] << i - last if last
    years[held[-3]] << y
    held = best
  end
  spans = days.first[0, 4].to_i..days.last[0, 4].to_i
  cycle = MONTHS.chars.select { |l| years[l].uniq.size >= spans.size / 2 }.join
  all = cycle.chars.flat_map { |l| offsets[l] }.sort
  next warn("#{sym}: keine Rollen gefunden") if all.empty?
  q = ->(p) { all[(all.size - 1) * p] }
  out[sym] = { cycle: cycle, offset: q.(0.5), q25: q.(0.25), q75: q.(0.75), n: all.size,
               per_month: cycle.chars.to_h { |l| s = offsets[l].sort; [l, s[s.size / 2]] } }
  warn "#{sym}: cycle #{cycle}, offset #{out[sym][:offset]} (#{out[sym][:q25]}..#{out[sym][:q75]}), n=#{all.size}"
end
puts JSON.pretty_generate(out)
