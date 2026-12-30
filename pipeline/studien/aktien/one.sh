s=$1; t=$(grep "^$s," tol.csv | cut -d, -f2)
[ -s lines/$s/done ] && exit 0
/usr/local/bin/ruby /usr/home/claude/cotcube/cotcube-swaplines/bin/lines_export_all.rb ser/$s.csv lines/$s $t:0.5,2:p:log > lines/$s.log 2>&1 && /usr/local/bin/ruby /usr/home/claude/cotcube/cotcube-swaplines/bin/lines_merge.rb ser/$s.csv $t lines/$s/p $s log >> lines/$s.log 2>&1 && rm -f lines/$s/p/lines_part_0.json && echo ok > lines/$s/done || echo $s >> errors
