// Site-local day boundaries; offsets are resolved at each boundary independently.
function midnight(date,zone){
 const [y,m,d]=date.split('-').map(Number),target=Date.UTC(y,m-1,d);let instant=target;
 const fmt=new Intl.DateTimeFormat('en-GB',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'});
 for(let i=0;i<4;i++){const p=Object.fromEntries(fmt.formatToParts(new Date(instant)).map(x=>[x.type,Number(x.value)]));const delta=target-Date.UTC(p.year,p.month-1,p.day,p.hour,p.minute,p.second);instant+=delta;if(!delta)return new Date(instant).toISOString()}
 throw new Error('This site date has an unsupported midnight transition.');
}
export function siteLocalDateTime(date,hhmm,zone){
 const [y,m,d]=date.split('-').map(Number);
 const [hh,mm]=hhmm.split(':').map(Number);
 const target=Date.UTC(y,m-1,d,hh,mm,0);
 let instant=target;
 const fmt=new Intl.DateTimeFormat('en-GB',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'});
 for(let i=0;i<4;i++){const p=Object.fromEntries(fmt.formatToParts(new Date(instant)).map(x=>[x.type,Number(x.value)]));const delta=target-Date.UTC(p.year,p.month-1,p.day,p.hour,p.minute,p.second);instant+=delta;if(!delta)return new Date(instant).toISOString()}
 return new Date(instant).toISOString();
}
export function siteDay(date,zone){const [y,m,d]=date.split('-').map(Number);const next=new Date(Date.UTC(y,m-1,d+1)).toISOString().slice(0,10);return {from:midnight(date,zone),to:midnight(next,zone)}}
