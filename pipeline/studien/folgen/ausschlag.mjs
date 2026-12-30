import fs from 'fs'; const P='/home/claude/swapdata/build/cur/all/pub/';
const M=JSON.parse(fs.readFileSync(P+'markets.json')).map(({sym})=>JSON.parse(fs.readFileSync(P+'market_'+sym+'.json')));
const ev=JSON.parse(fs.readFileSync('/home/claude/swapdata/events/pub/events.json')); const by=new Map(); for(const e of ev.events){if(!by.has(e[0]))by.set(e[0],[]);by.get(e[0]).push(e[1]);}
const all=[];
for(const m of M){const b=m.bars,r=b.map((x,i)=>i?Math.log(x[4]/b[i-1][4]):0);
 for(let i=61;i<b.length;i++){if(b[i][0]<'2000')continue;let s=0;for(let k=i-60;k<i;k++)s+=r[k]**2;const v=Math.sqrt(s/60);if(!v)continue;const z=r[i]/v;if(Math.abs(z)<3.5)continue;
  const f=h=>i+h<b.length?+((Math.log(b[i+h][4]/b[i][4])*100).toFixed(1)):null;
  all.push({d:b[i][0],s:m.sym,cat:m.cat,z:+z.toFixed(1),pct:+(r[i]*100).toFixed(1),gap:+(Math.log(b[i][1]/b[i-1][4])*100).toFixed(1),f1:f(1),f5:f(5),f20:f(20)});}}
const days=new Map(); for(const x of all){if(!days.has(x.d))days.set(x.d,[]);days.get(x.d).push(x);}
const D=[...days].sort((a,b)=>a[0]<b[0]?-1:1).map(([d,l])=>({d,ev:by.get(d)??[],n:l.length,cats:[...new Set(l.map(x=>x.cat))],max:Math.max(...l.map(x=>Math.abs(x.z))),l:l.sort((a,b)=>Math.abs(b.z)-Math.abs(a.z))}));
fs.writeFileSync(process.argv[2],JSON.stringify(D));
console.log('Ausschläge',all.length,'an Tagen',D.length,'| mit Termin am Tag',D.filter(x=>x.ev.length).length,'| ab 5:',all.filter(x=>Math.abs(x.z)>=5).length,'an',D.filter(x=>x.max>=5).length,'Tagen | mehrere Gruppen',D.filter(x=>x.cats.length>1).length);
console.log(Object.fromEntries([...new Set(all.map(x=>x.cat))].map(c=>[c,all.filter(x=>x.cat===c).length])));
for(const x of [...D].sort((a,b)=>b.max-a.max).slice(0,32))console.log(x.d,x.ev.join('+')||'-',x.l.slice(0,5).map(y=>`${y.s} ${y.pct}% (${y.z}) +5T ${y.f5}%`).join(' | '),x.n>5?`… ${x.n}`:'');
