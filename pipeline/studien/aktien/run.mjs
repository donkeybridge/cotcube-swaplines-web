// long entries in shares: line break, close beyond the line, pull-back to a rising support, chart figures, 20-day high;
// three exits; every trade against all other days of the same share, year and trend. node run.mjs SYM...
import { readFileSync, appendFileSync } from 'node:fs';
const R='/usr/home/claude/cotcube/cotcube-swaplines-web/';
const { applyBreaks, BREAK_DEFAULT } = await import(R+'uat/core/rules.mjs');
const { prepare, signalsIn } = await import(R+'uat/core/patterns.mjs');
const { rulesFor } = await import(R+'uat/core/rules.mjs');
const specs = rulesFor('signal').filter(r=>r.group==='123'||r.group==='figuren').map(r=>({id:r.id}));
const tol = new Map(readFileSync('tol.csv','utf8').trim().split('\n').map(l=>{const p=l.split(',');return [p[0],{fl:+p[1],idx:p[3],sec:p[4]}]}));
const sep=(t,n)=>{let c=0,q=-9;for(let k=0;k<n;k++){if(t[k]-q>1)c++;q=t[k];}return c;};
const ratio=(t,n)=>{const a=t[0],e=t[n-1],L=e-a;let b=0;for(let k=0;k<n;k++){const j=t[k];if(j-a>1&&e-j>1)b=Math.max(b,Math.min(j-a,e-j));}return L?b/L:0;};
const [,,out,...syms]=process.argv;
for(const sym of syms){
  let j; try{ j=JSON.parse(readFileSync(`lines/${sym}/p/viz.json`,'utf8')); }catch{ console.error('fehlt',sym); continue; }
  const {fl,idx}=tol.get(sym);
  const rows=readFileSync(`ser/${sym}.csv`,'utf8').trim().split('\n').slice(1).map(l=>l.split(','));
  const B=rows.map(r=>({d:r[0],o:+r[2],h:+r[3],l:+r[4],c:+r[5],v:+r[6]})),N=B.length;
  const at=new Float64Array(N),ma=new Float64Array(N),dv=new Float64Array(N);let s=0,m=0,v=0;
  for(let i=0;i<N;i++){s+=B[i].h-B[i].l;m+=B[i].c;v+=B[i].v*B[i].c;if(i>=20){s-=B[i-20].h-B[i-20].l;v-=B[i-20].v*B[i-20].c;}if(i>=200)m-=B[i-200].c;at[i]=s/Math.min(i+1,20);ma[i]=i>=199?m/200:NaN;dv[i]=v/Math.min(i+1,20);}
  const eur=sym.endsWith('.DX'),ok=i=>i>=250&&i<N-1&&dv[i]>=(eur?1e6:5e6)&&at[i]>0.002*B[i].c; // tradable, not a take-over candidate glued to its offer
  const cost=idx==='S&P 500'||idx==='DAX'||idx==='ETF'?0.001:0.002; // round trip, spread only
  // exits; entry on day k at price p, a = daily range known the evening before. Stop is checked before target.
  const exit=(k,p,a,kind,atOpen)=>{const r=2*a;let st=p-r,hi=p;const tg=p+2*r;
    for(let i=k;i<N;i++){const b=B[i];
      if(i>k&&b.o<=st)return [(b.o-p)/r,i];
      if(b.l<=st)return [(st-p)/r,i];
      if(kind===1&&(i>k||atOpen)&&b.h>=tg)return [(Math.max(i>k?b.o:tg,tg)-p)/r,i];
      if(kind===0){hi=Math.max(hi,b.c);st=Math.max(st,hi-3*a);}
      if(kind===2&&i-k===4&&b.c<p)return [(b.c-p)/r,i];
      if(i-k>=(kind===2?60:120))return [(b.c-p)/r,i];}
    return [(B[N-1].c-p)/r,N-1];};
  // control: every day, bought at the next open
  const base=new Map(),key=i=>B[i].d.slice(0,4)+(B[i].c>ma[i]?'+':'-');
  for(let i=0;i<N-1;i++)if(ok(i)){const p=B[i+1].o,q=base.get(key(i))??[0,0,0,0];for(let e=0;e<3;e++)q[e]+=exit(i+1,p,at[i],e,true)[0]-cost*p/(2*at[i]);q[3]++;base.set(key(i),q);}
  // orders per day: name -> Array(N) of prices for the next day
  const E={bruch:new Float64Array(N),bruch3m:new Float64Array(N),stuetze:new Float64Array(N),stuetze3m:new Float64Array(N)},res=[];
  const setL=j.lines.filter(l=>(l.s==='u'&&l.d==='f')||(l.s==='l'&&l.d==='r'));
  const brk=applyBreaks({n:setL.length,l:setL.map(l=>[l.s+l.d,[l.t[0],...l.t.slice(1).map((x,k)=>x-l.t[k])],l.m*1e6,l.b==null?null:l.b-l.t.at(-1)])},BREAK_DEFAULT,{bars:B,tick:.01,space:'log',tol:(Math.exp(fl)-1)*100}).l;
  const closeB=new Map();
  setL.forEach((l,z)=>{const up=l.s==='u',t=l.t,e=t.at(-1),b=brk[z][3]==null?N:e+brk[z][3],p0=Math.log(up?B[e].h:B[e].l),px=i=>Math.exp(p0-l.m*(e-i));
    let good=false,len=0;
    for(let k=t.length-1;k<t.length;k++){good=sep(t,k+1)>=3&&t[k]-t[0]>=20&&ratio(t,k+1)>=.15-1e-9;len=t[k]-t[0];if(!good)continue;
      const to=Math.min(k+1<t.length?t[k+1]-1:N-2,b-1,N-2);
      for(let i=t[k];i<=to;i++){const p=px(i+1),d=(up?1:-1)*(p-B[i].c)/at[i];if(d<=0||d>1)continue;
        const put=n=>{const q=E[n][i];if(!q||(up?p<q:p>q))E[n][i]=p;};put(up?'bruch':'stuetze');if(len>63)put(up?'bruch3m':'stuetze3m');}}
    if(up&&good&&b<N)closeB.set(b,Math.max(closeB.get(b)??0,len));});
  const fig=new Map();for(const [i,l] of signalsIn(prepare(B),0,N-1,{tick:.01,specs}))for(const x of l)if(x.dir==='long'&&!x.open&&(x.level==null||x.level>=1)){const n='f:'+x.id;if(!fig.has(n))fig.set(n,[]);fig.get(n).push([i,x.trigger]);}
  const rec=(n,i,k,p,open)=>{const a=at[i],q=base.get(key(i));if(!q||q[3]<20)return k;let last=k;const r=[];for(let e=0;e<3;e++){const [x,u]=exit(k,p,a,e,open);r.push(x-cost*p/(2*a));last=Math.max(last,e===0?u:k);}
    res.push([n,sym,B[k].d,B[i].c>ma[i]?1:0,...r.map(x=>x.toFixed(3)),...[0,1,2].map(e=>(q[e]/q[3]).toFixed(3))].join(','));return last;};
  for(const n in E){let busy=-1;for(let i=250;i<N-1;i++){const p=E[n][i];if(i<busy||!p||!ok(i))continue;const b=B[i+1],up=n[0]==='b';
    if(up?b.h<p:b.l>p)continue;const open=up?b.o>=p:b.o<=p;busy=rec(n,i,i+1,open?b.o:p,open);}}
  for(const [n,min] of [['schluss',0],['schluss3m',63]]){let busy=-1;for(const i of [...closeB.keys()].sort((a,b)=>a-b)){if(i<busy||i>=N-1||!ok(i)||closeB.get(i)<=min)continue;busy=rec(n,i,i+1,B[i+1].o,true);}}
  for(const [n,l] of fig){let busy=-1;for(const [i,t] of l){if(i<busy||!ok(i))continue;for(let k=i+1;k<=Math.min(i+5,N-1);k++)if(B[k].h>=t){if(!ok(k-1))break;const open=B[k].o>=t;busy=rec(n,k-1,k,open?B[k].o:t,open);break;}}}
  {let busy=-1;for(let i=250;i<N-1;i++){if(i<busy||!ok(i))continue;let h=0;for(let k=i-19;k<=i;k++)h=Math.max(h,B[k].h);if(B[i+1].h>h){const open=B[i+1].o>h;busy=rec('hoch20',i,i+1,open?B[i+1].o:h,open);}}}
  {let q=[...base.values()].reduce((a,x)=>a.map((y,k)=>y+x[k]),[0,0,0,0]);res.push(['BASE',sym,'',q[3],...q.slice(0,3).map(x=>(x/q[3]).toFixed(3))].join(','));}
  appendFileSync(out,res.join('\n')+'\n');
}
