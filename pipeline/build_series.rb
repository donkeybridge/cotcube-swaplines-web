# Swapline data basis: ratio back-adjusted continuous daily series per market, with ln prices, plus usability
# stats (median daily range in ticks).
# Roll rule from contracts.json "roll": { cycle, offset }: the held contract is kept until `offset` trading days
# relative to the last trading day of the month before its contract month, then the next contract of the cycle
# takes over (no daily max-volume switching, so no flapping). Markets without a rule fall back to the old
# most-liquid rule.
# Output: <OUT>/series/<SYM>.csv and <OUT>/usability.csv (OUT from env, default /var/cotcube/swaplines)
# Usage: OUT=/var/cotcube/swaplines_v2 ruby build_series.rb [SYM ...]
require 'csv'
require 'date'
require 'json'
require 'fileutils'

OUT = ENV.fetch('OUT', '/var/cotcube/swaplines')
MONTHS = 'FGHJKMNQUVXZ'
FileUtils.mkdir_p("#{OUT}/series")
SYMBOLS = ENV.fetch('SYMBOLS', '/usr/local/etc/cotcube/symbols.csv')
BARDATA = ENV.fetch('BARDATA', '/var/cotcube/bardata/daily')
symbols = CSV.read(SYMBOLS).map { |r| { id: r[0], sym: r[1], tick: r[6].to_f, type: r[9] } }
contracts = JSON.parse(File.read(File.join(__dir__, 'contracts.json')))
TICK_FIX = { 'SB' => 0.01, 'KC' => 0.05, 'CT' => 0.01, 'J6' => 0.00005 }
wanted = ARGV.empty? ? %w[A6 B6 D6 E6 J6 M6 N6 R6 S6 T6 DX ES NQ QR YM EW VI GE ZN ZT ZF TN ZL ZM ZS ZC ZW KE CC KC CT SB GC PL PA SI HE GF LE HG DL BJ OJ LS CL HO NG RB] : ARGV

# contract code <root><month letter><2-digit year> -> [year, month]
ym = ->(c) { y = c[-2..].to_i; [y + (y < 70 ? 2000 : 1900), MONTHS.index(c[-3]) + 1] }
# next contract of the cycle after the given one
def next_in_cycle(code, cycle, ym)
  y, m = ym.(code)
  loop do
    m += 1; (y += 1; m = 1) if m > 12
    return format('%s%s%02d', code[0..-4], MONTHS[m - 1], y % 100) if cycle.include?(MONTHS[m - 1])
  end
end

usability = []
symbols.select { |s| wanted.include?(s[:sym]) }.each do |s|
  file = "#{BARDATA}/#{s[:id]}/continuous.csv"
  next warn("#{s[:sym]}: keine Kurse") unless File.exist?(file)
  tick = TICK_FIX[s[:sym]] || s[:tick]
  rule = contracts.dig(s[:sym], 'roll')

  by_date = Hash.new { |h, k| h[k] = {} }
  CSV.foreach(file) do |c, d, o, h, l, cl, v, _|
    next if [o, h, l, cl].any? { |x| x.to_f <= 0 }
    by_date[d][c] = [o.to_f, h.to_f, l.to_f, cl.to_f, v.to_i]
  end
  days = by_date.keys.sort
  last_seen = {}
  days.each { |d| by_date[d].each_key { |c| last_seen[c] = d } }
  # trading-day index of the roll day for a held contract: offset relative to the last trading day of the month
  # before its contract month
  roll_index = lambda do |code|
    y, m = ym.(code)
    prev = Date.new(y, m, 1) << 1
    last = days.rindex { |d| d.start_with?(prev.strftime('%Y-%m')) }
    last && last + rule['offset']
  end

  held = nil; raw = []; prev = {}; seg = 0; ratios = []; rolls = 0; roll_at = nil
  days.each_with_index do |d, i|
    day = by_date[d]
    if held.nil?
      # start with the most liquid contract that belongs to the cycle (or any, without a rule)
      cands = rule ? day.select { |c, _| rule['cycle'].include?(c[-3]) } : day
      held = (cands.empty? ? day : cands).max_by { |_, b| b[4] }[0]
      roll_at = rule && roll_index.(held)
    else
      nxt = if rule
              n = next_in_cycle(held, rule['cycle'], ym)
              if day[held].nil? && day[n].nil? && d > last_seen[held]
                # held contract expired and the next one of the cycle is missing in the data: bridge with the most
                # liquid later one
                later = day.select { |c, _| rule['cycle'].include?(c[-3]) && (ym.(c) <=> ym.(held)) == 1 }
                gap = later.max_by { |_, b| b[4] }&.first
                warn "#{s[:sym]} #{d}: #{n} fehlt, weiter mit #{gap}" if gap
                n = gap || n
              end
              (roll_at && i >= roll_at && day[n]) || day[held].nil? ? n : nil
            else
              ml = day.max_by { |_, b| b[4] }[0]
              ml != held || day[held].nil? ? ml : nil
            end
      if nxt && day[nxt]
        # without a bar of the held contract today: ratio from the last day both traded
        both = day[held] ? day : prev
        ratios << (both[held] && both[nxt] ? both[nxt][3] / both[held][3] : 1.0)
        seg += 1; rolls += 1
        held = nxt
        roll_at = rule && roll_index.(held)
      elsif day[held].nil?
        next # held contract has no bar today and the next one neither: skip the day
      end
    end
    raw << [d, held, *day[held], seg]
    prev = day
  end
  factor = Array.new(seg + 1, 1.0)
  (seg - 1).downto(0) { |i| factor[i] = factor[i + 1] * ratios[i] }

  ranges = []
  CSV.open("#{OUT}/series/#{s[:sym]}.csv", 'w') do |out|
    out << %w[date contract open high low close volume ln_open ln_high ln_low ln_close]
    raw.each do |d, c, o, h, l, cl, v, sg|
      f = factor[sg]
      ranges << (h - l) / tick if tick.positive?
      out << [d, c, (o * f).round(6), (h * f).round(6), (l * f).round(6), (cl * f).round(6), v,
              *[o, h, l, cl].map { |x| Math.log(x * f).round(8) }]
    end
  end
  med = ranges.sort[ranges.size / 2].to_f
  usability << [s[:sym], s[:type], raw.first[0], raw.last[0], raw.size, rolls, tick, med.round(1), med >= 20 ? 'ok' : 'grob']
  warn "#{s[:sym]}: #{raw.size} Tage, #{rolls} Rolls#{rule ? " (Regel #{rule['cycle']} #{rule['offset']})" : ' (meistes Volumen)'}, Tagesspanne Median #{med.round(1)} Ticks"
end
CSV.open("#{OUT}/usability.csv", 'w') do |out|
  out << %w[symbol type first last days rolls ticksize median_range_ticks verdict]
  usability.sort_by { |u| u[7] }.each { |u| out << u }
end
warn 'done'
