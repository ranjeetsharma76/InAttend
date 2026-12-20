// Local-time helpers. The server receives explicit UTC instants for the user's local day/month.
export const tz=Intl.DateTimeFormat().resolvedOptions().timeZone||'UTC';
// Convert a calendar midnight in an IANA zone to an instant, including DST offsets.
export function zoneDate(d:Date,zone:string){return new Intl.DateTimeFormat('en-CA',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit'}).format(d)}
function zonedMidnight(date:string,zone:string){const [y,m,d]=date.split('-').map(Number),target=Date.UTC(y,m-1,d);let instant=target;const fmt=new Intl.DateTimeFormat('en-GB',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'});for(let i=0;i<4;i++){const p=Object.fromEntries(fmt.formatToParts(new Date(instant)).map(x=>[x.type,Number(x.value)]));const delta=target-Date.UTC(p.year,p.month-1,p.day,p.hour,p.minute,p.second);instant+=delta;if(!delta)break}return new Date(instant).toISOString()}
export function zonedDay(date:string,zone:string){const [y,m,d]=date.split('-').map(Number);const next=new Date(Date.UTC(y,m-1,d+1)).toISOString().slice(0,10);return {from:zonedMidnight(date,zone),to:zonedMidnight(next,zone),date}}
export function zonedMonth(year:number,month:number,zone:string){const first=`${year}-${pad(month+1)}-01`,next=new Date(Date.UTC(year,month+1,1)).toISOString().slice(0,10),last=new Date(Date.UTC(year,month+1,0));return {from:zonedMidnight(first,zone),to:zonedMidnight(next,zone),fromDate:first,toDate:last.toISOString().slice(0,10),days:last.getUTCDate()}}
export const pad=(n:number)=>String(n).padStart(2,'0');
export const ymd=(d:Date)=>`${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())}`;
export const fromYmd=(s:string)=>{const [y,m,d]=s.split('-').map(Number);return new Date(y,m-1,d)};
export function dayWindow(d=new Date()){const s=new Date(d.getFullYear(),d.getMonth(),d.getDate());const e=new Date(s);e.setDate(e.getDate()+1);return {from:s.toISOString(),to:e.toISOString(),date:ymd(s)}}
export function monthWindow(year:number,month:number){const s=new Date(year,month,1),e=new Date(year,month+1,1);const last=new Date(year,month+1,0);return {from:s.toISOString(),to:e.toISOString(),fromDate:ymd(s),toDate:ymd(last),days:last.getDate()}}
export const qs=(o:Record<string,string|number>)=>new URLSearchParams(Object.fromEntries(Object.entries(o).map(([k,v])=>[k,String(v)]))).toString();
export const time=(iso?:string|null)=>iso?new Intl.DateTimeFormat('en-IN',{hour:'2-digit',minute:'2-digit'}).format(new Date(iso)):'—';
export const dateTime=(iso?:string|null)=>iso?new Intl.DateTimeFormat('en-IN',{dateStyle:'medium',timeStyle:'short'}).format(new Date(iso)):'—';
export const longDate=(d:Date)=>new Intl.DateTimeFormat('en-IN',{weekday:'long',day:'numeric',month:'long',year:'numeric'}).format(d);
export const shortDate=(s:string)=>new Intl.DateTimeFormat('en-IN',{day:'numeric',month:'short'}).format(fromYmd(s));
export const fullDate=(s:string)=>new Intl.DateTimeFormat('en-IN',{day:'2-digit',month:'short',year:'numeric'}).format(fromYmd(s));
export const monthName=(y:number,m:number)=>new Intl.DateTimeFormat('en-IN',{month:'long',year:'numeric'}).format(new Date(y,m,1));
export const hm=(minutes:number)=>`${Math.floor(minutes/60)}h ${pad(Math.floor(minutes%60))}m`;
export const clock=(ms:number)=>{const s=Math.max(0,Math.floor(ms/1000));return `${pad(Math.floor(s/3600))}:${pad(Math.floor(s%3600/60))}:${pad(s%60)}`};
export const ageDays=(iso?:string|null)=>iso?Math.max(0,Math.floor((Date.now()-Date.parse(iso))/86400000)):0;
export const greeting=()=>{const h=new Date().getHours();return h<12?'Good morning':h<17?'Good afternoon':'Good evening'};
