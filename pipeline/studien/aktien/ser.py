# series for the line finder + tolerance (5 % of the median daily range, as for the futures)
import gzip,csv,os,math,statistics as st
D=os.path.expanduser('~/swapdata/stocks'); T=open('tol.csv','w')
for r in csv.DictReader(open(D+'/list.csv')):
    s=r['symbol']; f=f"{D}/bars/{s}.csv.gz"
    if not os.path.exists(f): continue
    B=[[x[0]]+[float(y) for y in x[1:6]] for x in (l.rstrip().split(',') for l in gzip.open(f,'rt'))]
    C=[]
    for i,b in enumerate(B):
        o,h,l,c=b[1:5]
        if min(o,h,l,c)<=0: continue
        if C and i+1<len(B) and (c/C[-1][4]<.2 and B[i+1][4]/c>5): continue   # single broken day (two Xetra shares, 2020-05-04)
        C.append([b[0],o,max(o,h,l,c),min(o,h,l,c),c,b[5]])
    if len(C)<400: continue
    rng=st.median(b[2]/b[3]-1 for b in C); T.write(f"{s},{math.log(1+.05*rng):.8g},{len(C)},{r['index']},{r['sector']}\n")
    with open(f'ser/{s}.csv','w') as g:
        g.write('date,contract,open,high,low,close,volume,ln_open,ln_high,ln_low,ln_close\n')
        for b in C: g.write(f"{b[0]},{s},"+','.join(f'{x:.8g}' for x in b[1:5])+f",{int(b[5])},"+','.join(f'{math.log(x):.8f}' for x in b[1:5])+'\n')
