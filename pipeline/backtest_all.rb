# COT signal backtest (event study), legacy commercials, 2001 .. 03/2023
# Output: one CSV row per (symbol, lookback, week) with signal scores and forward returns.
require_relative '/home/pepe/GEMS/cotcube-cftcsource/lib/cotcube-cftcsource'

CS       = Cotcube::CftcSource
HORIZONS = [1, 4, 8, 13] # weeks
OUT      = '/tmp/cot_backtest_all.csv'

symbols = YAML.safe_load(File.read('/usr/local/etc/cotcube/cftc_exports.yml')).values.flat_map(&:keys).uniq

# Back-adjusted close index from most-liquid contract (close-to-close, held contract's return on roll day)
def price_index(id)
  file = "/var/cotcube/bardata/daily/#{id}/continuous.csv"
  return nil unless File.exist?(file)

  by_date = Hash.new { |h, k| h[k] = {} }
  CSV.foreach(file) do |c, d, _o, _h, _l, cl, v, _oi|
    next if cl.to_f <= 0

    by_date[d][c] = [cl.to_f, v.to_i]
  end
  idx = {}
  level = 1.0
  held = nil
  by_date.keys.sort.each do |d|
    day = by_date[d]
    if held && day[held] && @prev_close
      level *= day[held][0] / @prev_close
    end
    ml = day.max_by { |_, (_, v)| v }[0]
    held = ml if held.nil? || day[held].nil? || ml != held
    @prev_close = day[held][0]
    idx[Date.parse(d)] = level
  end
  @prev_close = nil
  idx
end

def at_or_after(idx, dates, day)
  i = dates.bsearch_index { |x| x >= day }
  i && (dates[i] - day) <= 5 ? idx[dates[i]] : nil
end

CSV.open(OUT, 'w') do |out|
  out << %w[symbol lb report_date entry_date long net short ret_lost] +
         HORIZONS.flat_map { |h| ["ret_mon_#{h}", "ret_tue_#{h}"] }
  symbols.each do |sym|
    conf = Cotcube::Helpers.symbols(symbol: sym)
    conf = conf.first if conf.is_a?(Array)
    next warn("#{sym}: unknown symbol") if conf.nil? || conf.empty?

    idx = price_index(conf[:id])
    next warn("#{sym}: no price data") if idx.nil? || idx.empty?

    dates = idx.keys.sort
    [26, 55].each do |lb|
      lines = begin
        CS.signals(symbol: sym, report: :legacy, lookback: lb, count: 100_000, human: false, quiet: true)
      rescue StandardError => e
        warn "#{sym} #{lb}: #{e.class} #{e.message[0, 80]}"
        next
      end
      lines.each_slice(5) do |week|
        _, mon, long, net, short, = week.first.split(',')
        entry = Date.parse(mon)
        next if entry < Date.new(2001, 1, 8) || entry > dates.last

        report = entry - 6 # Tuesday as-of date
        p_tue = at_or_after(idx, dates, report)
        p_mon = at_or_after(idx, dates, entry)
        next if p_tue.nil? || p_mon.nil?

        row = [sym, lb, report, entry, long, net, short, (p_mon / p_tue - 1).round(5)]
        HORIZONS.each do |h|
          ex = at_or_after(idx, dates, entry + 7 * h)
          row << (ex ? (ex / p_mon - 1).round(5) : nil)
          ex_t = at_or_after(idx, dates, report + 7 * h)
          row << (ex_t ? (ex_t / p_tue - 1).round(5) : nil)
        end
        out << row
      end
      warn "#{sym} #{lb}: ok"
    end
  end
end
warn "done -> #{OUT}"
