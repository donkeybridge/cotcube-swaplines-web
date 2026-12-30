import fs from 'fs'; const P='/home/claude/swapdata/build/cur/all/pub/';
const M=JSON.parse(fs.readFileSync(P+'markets.json')).map(({sym})=>JSON.parse(fs.readFileSync(P+'market_'+sym+'.json')));
for(const a of process.argv.slice(2)){const [d,own]=a.split(':');console.log('\n##',d);const R=[];
 for(const m of M){const b=m.bars,i=b.findIndex(x=>x[0]>=d);if(i<62)continue;const r=k=>Math.log(b[k][4]/b[k-1][4]);let s=0;for(let k=i-60;k<i;k++)s+=r(k)**2;const v=Math.sqrt(s/60);
  const row={s:m.sym,day:[0,1,2,3,4,5].map(k=>i+k<b.length?+(r(i+k)/v).toFixed(1):null),pct:[0,1,2,3,4,5].map(k=>+(r(i+k)*100).toFixed(1)),f20:+(Math.log(b[i+20]?.[4]/b[i][4])*100).toFixed(1)};
  if(own.split(',').includes(m.sym))console.log('selbst',m.sym,b[i][0],'Tage 0-5 %',row.pct.join(' '),'| +20T',row.f20);R.push(row);}
 console.log('Tag 0 andere:',R.filter(x=>Math.abs(x.day[0])>=2.5).map(x=>`${x.s} ${x.pct[0]}% (${x.day[0]})`).join(', '));
 console.log('erst später:',R.filter(x=>Math.abs(x.day[0])<1.5).flatMap(x=>x.day.slice(1).map((z,k)=>[x.s,k+1,z,x.pct[k+1]])).filter(x=>Math.abs(x[2])>=2.5).map(x=>`${x[0]} T+${x[1]} ${x[3]}% (${x[2]})`).join(', '));}
