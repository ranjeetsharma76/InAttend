// Isolated in-memory load probe. Never touches the preview database.
import {performance} from 'node:perf_hooks';
import {randomUUID} from 'node:crypto';
import {openDatabase} from '../server/database.js';
import {createApp} from '../server/app.js';

const db=await openDatabase({sqlitePath:':memory:'});
const server=createApp(db,{setupKey:'0123456789abcdef0123456789abcdef'}).listen(0,'127.0.0.1');
await new Promise(resolve=>server.once('listening',resolve));
try {
 const base=`http://127.0.0.1:${server.address().port}`;
 const post=(path,body)=>fetch(base+path,{method:'POST',headers:{connection:'close',origin:'http://localhost:3000','content-type':'application/json'},body:JSON.stringify(body)});
 const setup=await post('/api/setup',{setupKey:'0123456789abcdef0123456789abcdef',companyName:'Load Test',username:'load-admin',displayName:'Load Admin',password:'StrongPassword#1'});
 if(!setup.ok)throw Error(`Setup failed: ${setup.status}`);
 const cookie=(await post('/api/login',{username:'load-admin',password:'StrongPassword#1'})).headers.get('set-cookie').split(';')[0];
 const company=(await db.query('SELECT id FROM companies'))[0].id;
 const actor=(await db.query('SELECT id FROM users WHERE company_id=?',[company]))[0].id;
 const cookies=[cookie];for(let i=2;i<=4;i++){const id=randomUUID(),name=`load-admin-${i}`;await db.query('INSERT INTO users(id,company_id,username,display_name,password_hash,role) SELECT ?,company_id,?,?,password_hash,role FROM users WHERE id=?',[id,name,`Load Admin ${i}`,actor]);for(const role of ['hr_admin','attendance_admin','system_admin'])await db.query('INSERT INTO role_assignments(id,user_id,company_id,role,created_at,created_by) VALUES(?,?,?,?,?,?)',[randomUUID(),id,company,role,'2026-01-01',actor]);const login=await post('/api/login',{username:name,password:'StrongPassword#1'});if(!login.ok)throw Error(`Load login failed: ${login.status}`);cookies.push(login.headers.get('set-cookie').split(';')[0])}
 await db.query('INSERT OR REPLACE INTO leave_calendars(company_id,weekly_off_days) VALUES(?,?)',[company,'[0,6]']);
 for(let i=1;i<=3;i++)await db.query('INSERT INTO sites(id,company_id,code,name,time_zone,status,created_at) VALUES(?,?,?,?,?,?,?)',[`load-site-${i}`,company,`LOAD${i}`,`Site ${i}`,'Asia/Kolkata','Active','2026-01-01']);
 await db.query("WITH RECURSIVE n(x) AS (SELECT 1 UNION ALL SELECT x+1 FROM n WHERE x<15000) INSERT INTO employees(id,company_id,employee_number,display_name,email,status,created_at) SELECT 'load-'||x,?,'N'||x,'Load Person '||x,'load'||x||'@example.invalid','Active','2026-01-01' FROM n",[company]);
 await db.query("INSERT INTO employments(id,company_id,employee_id,start_date,created_at,created_by) SELECT 'emp-'||id,company_id,id,'2025-01-01','2026-01-01',? FROM employees WHERE company_id=? AND id LIKE 'load-%'",[actor,company]);
 await db.query("INSERT INTO employee_assignments(id,company_id,employee_id,employment_id,effective_from,site_id,created_at,created_by) SELECT 'assignment-'||e.id,e.company_id,e.id,'emp-'||e.id,'2025-01-01','load-site-'||(1+(CAST(SUBSTR(e.id,6) AS INTEGER)%3)),'2026-01-01',? FROM employees e WHERE e.company_id=? AND e.id LIKE 'load-%'",[actor,company]);
 const start=performance.now();
 process.stdout.write('Seeding full-month punch evidence in an isolated in-memory database...\n');
 await db.query("WITH RECURSIVE d(n) AS (SELECT 0 UNION ALL SELECT n+1 FROM d WHERE n<29), p(n) AS (SELECT 0 UNION ALL SELECT 1) INSERT INTO punches(id,company_id,employee_id,occurred_at,direction,source,created_at) SELECT 'p-'||e.id||'-'||d.n||'-'||p.n,e.company_id,e.id,date('2026-11-01','+'||d.n||' days')||CASE WHEN p.n=0 THEN 'T03:30:00.000Z' ELSE 'T12:30:00.000Z' END,CASE WHEN p.n=0 THEN 'IN' ELSE 'OUT' END,'Web','2026-11-30T00:00:00Z' FROM employees e CROSS JOIN d CROSS JOIN p WHERE e.company_id=? AND e.id LIKE 'load-%' AND strftime('%w',date('2026-11-01','+'||d.n||' days')) NOT IN ('0','6')",[company]);
 const punches=Number((await db.query('SELECT COUNT(*) AS n FROM punches WHERE company_id=?',[company]))[0].n);
 process.stdout.write(`Seeded ${punches} punches in ${Math.round(performance.now()-start)} ms; starting four concurrent requests.\n`);
 const originalQuery=db.query;let slowReported=0;db.query=async(sql,args=[])=>{const before=performance.now();try{return await originalQuery(sql,args)}finally{const ms=performance.now()-before;if(ms>500&&slowReported++<8)process.stdout.write(`Slow query ${Math.round(ms)} ms: ${sql.replace(/\s+/g,' ').slice(0,140)}\n`)}};
 const paths=['page=1&pageSize=100','page=100&pageSize=100','q=Load%20Person%2015000','exceptionsOnly=1'];
 const results=await Promise.all(paths.map(async(path,i)=>{const before=performance.now();const response=await fetch(`${base}/api/heatmap/attendance?scope=org_rollup&month=2026-11&${path}`,{headers:{cookie:cookies[i]}});const data=await response.json();const result={path,status:response.status,ms:Math.round(performance.now()-before),total:data.total,rows:data.rows?.length,error:data.error};process.stdout.write(`Completed: ${JSON.stringify(result)}\n`);return result}));
 process.stdout.write(JSON.stringify({employees:15000,punches,seedAndRunMs:Math.round(performance.now()-start),concurrentRequests:paths.length,results},null,2)+'\n');
 const expected=[[15000,100],[15000,100],[1,1],[0,0]];
 if(punches!==630000 || results.some((x,i)=>x.status!==200||x.total!==expected[i][0]||x.rows!==expected[i][1])){
   throw Error('Heatmap fixture count, matching totals or returned page size changed.');
 }
} finally {await new Promise(resolve=>server.close(resolve));await db.close()}
