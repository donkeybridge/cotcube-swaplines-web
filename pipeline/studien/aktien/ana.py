import csv,glob,collections,math
info={}
for l in open('tol.csv'):
    p=l.rstrip().split(','); info[p[0]]=(p[3],p[4])
grp=lambda s: {'DAX':'DE','DE übrige':'DE','ETF':'ETF','S&P 500':'US','S&P 500 ehemalig':'USx'}[info[s][0]]
T=[];BASE=collections.defaultdict(list)
for f in glob.glob('res/*.csv'):
    for r in csv.reader(open(f)):
        if r[0]=='BASE': BASE[grp(r[1])].append((int(r[3]),[float(x) if x!='NaN' else 0 for x in r[4:7]])); continue
        T.append((r[0],r[1],grp(r[1]),r[2],r[3],[float(x) for x in r[4:7]],[float(x) for x in r[7:10]]))
print(len(T),'Trades'); X=['3ATR nach','2R Ziel','halten60']
for g,v in BASE.items(): n=sum(a for a,_ in v); print('Zufall',g,len(v),'Aktien',n,'Tage',[round(sum(a*b[e] for a,b in v)/n,3) for e in range(3)])
def st(L,e):
    n=len(L)
    if n<30: return None
    x=[t[5][e]-t[6][e] for t in L]; m=sum(x)/n; c=collections.defaultdict(float)
    for t,y in zip(L,x): c[t[3][:7]]+=y-m
    return n,sum(t[5][e] for t in L)/n,m,1.96*math.sqrt(sum(v*v for v in c.values()))/n
def show(title,flt,names):
    print('\n##',title)
    for n in names:
        L=[t for t in T if t[0]==n and flt(t)]; o=[]
        for e in range(3):
            s=st(L,e); o.append('-' if not s else f'{s[1]:+.2f} | {s[2]:+.3f} ±{s[3]:.3f}{"*" if abs(s[2])>s[3] else " "}')
        print(f'{n:11}{len(L):7}  '+'   '.join(o))
names=sorted({t[0] for t in T}); print('Spalten: R je Trade | gegen Zufall ±95 %',X)
US=('US','USx')
show('USA bis 2014',lambda t:t[2] in US and t[3]<'2015',names); show('USA ab 2015',lambda t:t[2] in US and t[3]>='2015',names)
show('Deutschland ab 2021',lambda t:t[2]=='DE',names); show('ETF',lambda t:t[2]=='ETF',names)
show('USA über 200-Tage',lambda t:t[2] in US and t[4]=='1',names); show('USA unter 200-Tage',lambda t:t[2] in US and t[4]=='0',names)
for n in ('bruch3m','stuetze3m','f:123','schluss3m','hoch20'):
    print('\n## Branchen',n)
    for s in sorted({v[1] for v in info.values() if v[0]=='S&P 500'}):
        r=[]
        for f in (lambda d:d<'2015',lambda d:d>='2015'):
            q=st([t for t in T if t[0]==n and t[2]=='US' and info[t[1]][1]==s and f(t[3])],0); r.append('-' if not q else f'{q[0]:5} {q[2]:+.3f} ±{q[3]:.3f}{"*" if abs(q[2])>q[3] else " "}')
        print(f'{s:26}','  '.join(r))
