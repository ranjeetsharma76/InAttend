// Local, isolated benchmark. No production data or device is contacted.
import {performance} from 'node:perf_hooks';
import {openDatabase} from '../server/database.js';
import {createApp} from '../server/app.js';

const count=Number(process.env.INATTEND_BENCH_PUNCHES||10000),runs=Number(process.env.INATTEND_BENCH_RUNS||20);
if(!Number.isInteger(count)||count<1||count>100000||!Number.isInteger(runs)||runs<2||runs>100)throw new Error('Invalid benchmark parameters.');
const db=await openDatabase({provider:'sqlite',sqlitePath:':memory:'}),server=createApp(db,{setupKey:'Test-only-setup-key-123456789012345'}).listen(0,'127.0.0.1');
await new Promise(r=>server.once('listening',r));
try{
 const base=`http://127.0.0.1:${server.address().port}`,password='Testing-Password-2026!',req=(path,method='GET',body,cookie)=>fetch(base+path,{method,headers:{origin:'http://localhost:5173',...(body?{'content-type':'application/json'}:{}),...(cookie?{cookie}:{})},...(body?{body:JSON.stringify(body)}:{})});
 async function checked(response){if(!response.ok)throw new Error(`Request failed: ${response.status} ${await response.text()}`);return response}
 await checked(await req('/api/setup','POST',{setupKey:'Test-only-setup-key-123456789012345',companyName:'Benchmark',username:'admin',displayName:'Admin',password}));
 const login=async name=>(await checked(await req('/api/login','POST',{username:name,password}))).headers.get('set-cookie').split(';')[0],admin=await login('admin');
 const siteA=(await (await checked(await req('/api/org/sites','GET',undefined,admin))).json())[0].id,siteB=(await (await checked(await req('/api/org/sites','POST',{code:'B',name:'Site B',timeZone:'Asia/Kolkata'},admin))).json()).id;
 async function employee(number,siteId){return (await (await checked(await req('/api/employees','POST',{employeeNumber:number,displayName:number,email:`${number}@benchmark.test`,siteId},admin))).json()).id}
 const a=await employee('scopea',siteA),b=await employee('scopeb',siteB),account=(await (await checked(await req('/api/employee-accounts','POST',{employeeId:a,username:'limited',password,role:'employee'},admin))).json()).id;
 await checked(await req('/api/access/assignments','POST',{userId:account,role:'attendance_admin',siteId:siteA},admin));const limited=await login('limited');
 const company=(await db.query('SELECT company_id FROM employees WHERE id=?',[a]))[0].company_id,now=new Date().toISOString(),earlier=new Date(Date.now()-1000).toISOString();
 await db.query("WITH RECURSIVE n(x) AS (SELECT 1 UNION ALL SELECT x+1 FROM n WHERE x<100) INSERT INTO punches(id,company_id,employee_id,occurred_at,direction,source,created_at) SELECT 'bench-a-'||printf('%06d',x),?,?,?,'IN','Manual',? FROM n",[company,a,earlier,earlier]);
 await db.query("WITH RECURSIVE n(x) AS (SELECT 1 UNION ALL SELECT x+1 FROM n WHERE x<?) INSERT INTO punches(id,company_id,employee_id,occurred_at,direction,source,created_at) SELECT 'bench-b-'||printf('%06d',x),?,?,?,'IN','Manual',? FROM n",[count,company,b,now,now]);
 const times=[];for(let i=0;i<runs+2;i++){const start=performance.now(),response=await checked(await req('/api/punches','GET',undefined,limited)),data=await response.json(),ms=performance.now()-start;if(data.length!==100||data.some(x=>x.employee_number!=='scopea'))throw new Error('Site filtering returned unexpected results.');if(i>=2)times.push(ms)}times.sort((a,b)=>a-b);
 const device=(await (await checked(await req('/api/devices','POST',{code:'BENCH',name:'Benchmark reader',vendor:'Matrix',siteId:siteA},limited))).json()).id,token=(await (await checked(await req(`/api/devices/${device}/credential`,'POST',{},limited))).json()).token,reads=[],burst=500,burstStart=performance.now();let next=0;
 const worker=async()=>{for(;;){const n=next++;if(n>=burst)return;const response=await fetch(base+'/api/device-events',{method:'POST',headers:{authorization:`Bearer ${token}`,'content-type':'application/json'},body:JSON.stringify({externalId:`bench-${n}`,employeeId:a,occurredAt:new Date().toISOString(),direction:n%2?'OUT':'IN'})});await checked(response)}};
 const reader=async()=>{for(let i=0;i<20;i++){const start=performance.now(),response=await checked(await req('/api/punches','GET',undefined,limited));await response.json();reads.push(performance.now()-start)}};
 await Promise.all([...Array.from({length:10},worker),reader()]);const burstMs=performance.now()-burstStart,stored=(await db.query("SELECT COUNT(*) AS n FROM device_events WHERE device_id=?",[device]))[0].n;if(Number(stored)!==burst)throw new Error('Device events were dropped.');reads.sort((a,b)=>a-b);
 console.log(JSON.stringify({dataset:{authorizedPunches:100,newerOtherSitePunches:count},runs,provider:'in-memory SQLite',punchList:{path:'HTTP GET /api/punches',latencyMs:{min:+times[0].toFixed(2),median:+times[Math.floor(times.length/2)].toFixed(2),p95:+times[Math.ceil(times.length*.95)-1].toFixed(2),max:+times.at(-1).toFixed(2)}},deviceBurst:{events:burst,concurrentClients:10,elapsedMs:+burstMs.toFixed(2),eventsPerMinute:+(burst*60000/burstMs).toFixed(1),concurrentReadP95Ms:+reads[Math.ceil(reads.length*.95)-1].toFixed(2)}},null,2));
}finally{await new Promise(r=>server.close(r));await db.close()}
