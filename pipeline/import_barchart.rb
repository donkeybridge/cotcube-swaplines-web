# Imports Barchart daily bars (rows "CONTRACT,date,open,high,low,close,volume,oi", e.g. from the browser backfill)
# into cotcube bardata: per contract file <id>/<M><YY>.csv and <id>/continuous.csv. Existing rows win on overlap
# (history stays as it was), only new (contract, date) rows are added.
# Before writing, the overlap is checked per market: closes on common days must agree (same price units).
# --refresh: in the last 14 days the new row wins (volume, open interest and settlement are only final the next morning).
# The last line tells how many candles are new or have other prices.
# Usage: ruby import_barchart.rb [--write] [--refresh] file.csv.gz [...]   (without --write: dry run, report only)
require 'csv'
require 'zlib'

DATA = ENV.fetch('BARDATA', '/var/cotcube/bardata/daily')
write = ARGV.delete('--write')
refresh = ARGV.delete('--refresh')
require 'date'
SINCE = (Date.today - 14).to_s
fresh = fixed = 0
symbols = CSV.read('/usr/local/etc/cotcube/symbols.csv').to_h { |r| [r[1], r[0]] }
# Barchart quotes some markets in other units than bardata (J6: per yen instead of per 100 yen)
SCALE = { 'J6' => 100.0 }

new_rows = Hash.new { |h, k| h[k] = {} } # sym -> { [contract, date] => row }
ARGV.each do |f|
  Zlib::GzipReader.open(f) do |gz|
    gz.each_line do |l|
      next if l.start_with?('#') || l.strip.empty?
      r = l.strip.split(',')
      next unless r.size == 8
      k = SCALE[r[0][0..1]]
      r[2..5] = r[2..5].map { |v| (v.to_f * k).round(8).to_s } if k
      new_rows[r[0][0..1]][[r[0], r[1]]] = r
    end
  end
end

problems = []
new_rows.keys.sort.each do |sym|
  id = symbols[sym] or (problems << "#{sym}: unbekanntes Symbol"; next)
  dir = "#{DATA}/#{id}"
  cont = "#{dir}/continuous.csv"
  old = File.exist?(cont) ? CSV.read(cont).to_h { |r| [[r[0], r[1]], r] } : {}
  common = new_rows[sym].keys & old.keys
  ratios = common.filter_map { |k| o = old[k][5].to_f; n = new_rows[sym][k][5].to_f; n / o if o.positive? && n.positive? }.sort
  med = ratios.empty? ? nil : ratios[ratios.size / 2]
  off = ratios.count { |q| (q - 1).abs > 0.002 }
  added = new_rows[sym].keys - old.keys
  last_old = old.keys.map(&:last).max
  ok = med.nil? || ((med - 1).abs < 0.002 && off <= [3, ratios.size / 20].max)
  problems << "#{sym}: Einheiten passen nicht (Median #{med&.round(4)}, #{off} Abweichungen)" unless ok
  puts format('%-3s %s  alt bis %s  überlappend %5d  Median %-8s  abweichend %3d  neu %6d  %s',
              sym, id, last_old, common.size, med&.round(5), off, added.size, ok ? 'ok' : 'PRÜFEN')
  next unless ok

  # rows to take over from the new fetch: same contract and day, something differs; volume or OI 0 means "not there yet"
  redo_keys = refresh ? common.select { |k| k.last >= SINCE }.select do |k|
    n, o = new_rows[sym][k], old[k]
    [6, 7].each { |i| n[i] = o[i] if n[i].to_f.zero? }
    n[2..5].all? { |v| v.to_f.positive? } && n[2..7].map(&:to_f) != o[2..7].map(&:to_f)
  end : []
  moved = redo_keys.select { |k| new_rows[sym][k][2..5].map(&:to_f) != old[k][2..5].map(&:to_f) }
  moved.each { |k| puts "    korrigiert #{k.join(' ')}: #{old[k][2..5].join(' ')} -> #{new_rows[sym][k][2..5].join(' ')}" }
  fresh += added.size
  fixed += moved.size
  next unless write && (added.any? || redo_keys.any?)

  # per contract files: existing rows + new rows, sorted by date
  (added + redo_keys).group_by(&:first).each do |contract, keys|
    file = "#{dir}/#{contract[2..4]}.csv"
    rows = File.exist?(file) ? CSV.read(file) : []
    rows.reject! { |r| redo_keys.include?([contract, r[1]]) }
    have = rows.to_h { |r| [r[1], true] }
    rows += keys.reject { |k| have[k.last] }.map { |k| new_rows[sym][k] }
    CSV.open(file, 'w') { |csv| rows.sort_by { |r| r[1] }.each { |r| csv << r } }
  end
  all = old.merge((added + redo_keys).to_h { |k| [k, new_rows[sym][k]] })
  CSV.open(cont, 'w') { |csv| all.values.sort_by { |r| [r[1], r[0]] }.each { |r| csv << r } }
end
puts problems.empty? ? 'keine Probleme' : "PROBLEME:\n  #{problems.join("\n  ")}"
puts write ? 'geschrieben' : 'Probelauf, nichts geschrieben (mit --write übernehmen)'
puts "KERZEN neu #{fresh} korrigiert #{fixed}"
