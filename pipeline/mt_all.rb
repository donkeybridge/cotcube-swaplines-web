# All markets: COT signal + Markttechnik entry (break of Punkt 2 within WINDOW days) + Voigt trailing exit.
# Daily bars of the most liquid contract, ratio back-adjusted. Stop is hit on touch.
require 'csv'
require 'date'

ROWS    = ARGV[0] || '/tmp/cot_backtest_all.csv'
WINDOW  = 10
IDS     = CSV.read('/usr/local/etc/cotcube/symbols.csv').to_h { |r| [r[1], r[0]] }

def load_bars(id)
  file = "/var/cotcube/bardata/daily/#{id}/continuous.csv"
  return nil unless File.exist?(file)
  by_date = Hash.new { |h, k| h[k] = {} }
  CSV.foreach(file) do |c, d, o, h, l, cl, v, _|
    next if cl.to_f <= 0 || o.to_f <= 0 || h.to_f <= 0 || l.to_f <= 0
    by_date[d][c] = [o.to_f, h.to_f, l.to_f, cl.to_f, v.to_i]
  end
  held = nil; raw = []; seg = 0; ratios = []
  by_date.keys.sort.each do |d|
    day = by_date[d]
    ml = day.max_by { |_, b| b[4] }[0]
    if held.nil?
      held = ml
    elsif ml != held || day[held].nil?
      ratios << (day[held] ? day[ml][3] / day[held][3] : 1.0)
      seg += 1
      held = ml
    end
    b = day[held]
    raw << [Date.parse(d), b[0], b[1], b[2], b[3], seg]
  end
  factor = Array.new(seg + 1, 1.0)
  (seg - 1).downto(0) { |s| factor[s] = factor[s + 1] * ratios[s] }
  raw.map { |d, o, h, l, c, s| f = factor[s]; [d, o * f, h * f, l * f, c * f] }
end

def swing(bars, k, dir)
  return false if k < 2 || k + 2 >= bars.size
  col = dir.positive? ? 3 : 2
  v = bars[k][col]
  (k - 2..k + 2).all? { |m| m == k || (dir.positive? ? bars[m][col] > v : bars[m][col] < v) }
end

def first_idx(dates, day)
  i = dates.bsearch_index { |x| x >= day }
  i && (dates[i] - day) <= 5 ? i : nil
end

def simulate_mt(bars, dates, signals, window)
  trades = []
  free_from = Date.new(1900)
  signals.each do |entry_day, dir|
    next if entry_day < free_from
    i0 = first_idx(dates, entry_day) or next
    fav_col = dir.positive? ? 2 : 3
    adv_col = dir.positive? ? 3 : 2
    better = ->(a, b) { dir.positive? ? a > b : a < b }
    i = nil; entry = nil; stop = nil
    (i0...[i0 + window, bars.size].min).each do |j|
      k = (j - 3).downto([j - 60, 2].max).find do |m|
        swing(bars, m, -dir) && (m + 1...j).all? { |q| better.(bars[m][fav_col], bars[q][fav_col]) }
      end
      next if k.nil?
      p2 = bars[k][fav_col]
      next unless better.(bars[j][fav_col], p2)
      i = j
      entry = dir.positive? ? [bars[j][1], p2].max : [bars[j][1], p2].min
      stop = bars[(k + 1)...j].map { |b| b[adv_col] }.send(dir.positive? ? :min : :max)
      break
    end
    next if i.nil? || stop.nil?
    ext = bars[i][fav_col]; corr = nil; exit_px = nil; j = i + 1
    while j < bars.size
      _, o, h, l, = bars[j]
      if dir.positive? && l <= stop
        exit_px = o < stop ? o : stop; break
      elsif dir.negative? && h >= stop
        exit_px = o > stop ? o : stop; break
      end
      fav = dir.positive? ? h : l
      adv = dir.positive? ? l : h
      if better.(fav, ext)
        stop = corr if corr && better.(corr, stop)
        corr = nil; ext = fav
      else
        corr = adv if corr.nil? || better.(corr, adv)
      end
      j += 1
    end
    break if exit_px.nil?
    trades << { sym: nil, ret: dir * (exit_px / entry - 1), days: j - i }
    free_from = dates[j] + 1
  end
  trades
end

STRATS = {
  'net_bull'   => ['net',   1], 'net_bear'   => ['net',   -1],
  'short_bull' => ['short', 1], 'short_bear' => ['short', -1],
  'long_bull'  => ['long',  1], 'long_bear'  => ['long',  -1]
}.freeze

rows = CSV.read(ROWS, headers: true, converters: :numeric).map(&:to_h)
out = CSV.open('/tmp/mt_all_trades.csv', 'w')
out << %w[symbol strategy lb ret days]
rows.group_by { |r| r['symbol'] }.each do |sym, rs|
  bars = load_bars(IDS[sym])
  next warn("#{sym}: keine Kurse") if bars.nil? || bars.size < 500
  dates = bars.map(&:first)
  mondays = rs.select { |r| r['lb'] == 26 }.map { |r| Date.parse(r['entry_date'].to_s) }.sort.uniq
  { 'base_long' => 1, 'base_short' => -1 }.each do |name, d|
    simulate_mt(bars, dates, mondays.map { |m| [m, d] }, WINDOW).each { |t| out << [sym, name, 0, t[:ret].round(5), t[:days]] }
  end
  [26, 55].each do |lb|
    all = rs.select { |r| r['lb'] == lb }.sort_by { |r| r['entry_date'] }
    STRATS.each do |name, (col, sign)|
      sig = all.select { |r| r[col].abs >= 10 && (r[col] <=> 0) == sign }.map { |r| [Date.parse(r['entry_date'].to_s), sign] }
      simulate_mt(bars, dates, sig, WINDOW).each { |t| out << [sym, name, lb, t[:ret].round(5), t[:days]] }
    end
  end
  warn "#{sym}: ok (#{bars.first[0]} .. #{bars.last[0]})"
end
out.close
warn 'done'
