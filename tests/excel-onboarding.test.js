import test from 'node:test';
import assert from 'node:assert/strict';
import {openDatabase} from '../server/database.js';
import {createApp} from '../server/app.js';

test('Excel onboarding validates the whole batch and publishes matching shifts and reporting lines atomically',async t=>{
  const db=await openDatabase({provider:'sqlite',sqlitePath:':memory:'});
  const setupKey='Excel-onboarding-test-setup-key-2026';
  const server=createApp(db,{setupKey}).listen(0,'127.0.0.1');
  await new Promise(r=>server.once('listening',r));
  t.after(async()=>{await new Promise(r=>server.close(r));await db.close()});
  let cookie='';
  async function api(path,body,status){
    const res=await fetch('http://127.0.0.1:'+server.address().port+'/api/'+path,{
      method:body?'POST':'GET',headers:{cookie,origin:'http://localhost:5173','Content-Type':'application/json'},
      body:JSON.stringify(body)
    });
    if(path==='login')cookie=res.headers.get('set-cookie').split(';')[0];
    const value=await res.json().catch(()=>null);
    assert.ok(status?res.status===status:res.ok,path+' '+res.status+' '+JSON.stringify(value));
    return value;
  }
  const login={username:'admin',password:'Testing-Password-2026!'};
  await api('setup',{...login,setupKey,displayName:'Admin',companyName:'Training'});
  await api('login',login);
  const [site]=await api('org/sites');
  for(const kind of ['department','designation'])await api('org/masters',{kind,code:'OPS',name:'Operations'});
  await api('shifts/masters',{code:'NIGHT',siteId:site.id,name:'Night',startTime:'22:00',endTime:'06:00',overnight:true});
  const row={row:2,number:'001',first:'Team',last:'Member',email:'member@example.test',phone:'',site:site.code,
    hireDate:'2025-01-01',department:'Operations',designation:'Operations',shift:'NIGHT',days:[0,6],manager:'002',workMode:'Site'};
  const lead={...row,row:3,number:'002',first:'Team',last:'Lead',email:'lead@example.test',manager:'',days:[0]};
  const send=(rows,status,preview)=>api('imports/onboarding',{rows,preview},status);
  for(const change of [{manager:'001'},{manager:'missing'},{email:lead.email},{shift:'unknown'},{hireDate:'2026-02-30'},{days:[8]}]){
    await send([{...row,...change},lead],400);
  }
  await send([row,{...lead,manager:'001'}],400);
  const rows=[row,lead];
  const {preview,employees}=await send(rows,200);
  assert.equal(employees[0].manager,'Team Lead');
  assert.equal(employees[0].off,'Sun, Sat');
  await send([{...row,days:[0]},lead],409,preview);
  assert.equal((await db.query('SELECT id FROM employees')).length,0);
  await db.query("CREATE TRIGGER fail_roster BEFORE INSERT ON shift_rosters BEGIN SELECT RAISE(ABORT,'stop'); END");
  await send(rows,500,preview);
  assert.equal((await db.query('SELECT id FROM employees')).length,0);
  await db.query('DROP TRIGGER fail_roster');
  const saved=await send(rows,201,preview);
  assert.equal(saved.imported,2);
  assert.equal(saved.managers,1);
  assert.deepEqual(await send(rows,201,preview),saved);
  await send(rows,400);
  const [line]=await db.query('SELECT e.employee_number AS worker,m.employee_number AS boss FROM reporting_lines r JOIN employees e ON e.id=r.employee_id JOIN employees m ON m.id=r.manager_employee_id');
  assert.equal(line.worker,'001');assert.equal(line.boss,'002');
  const roster=await db.query('SELECT e.employee_number AS code,r.* FROM shift_rosters r JOIN employees e ON e.id=r.employee_id');
  assert.equal(roster.length,saved.rosters);
  for(const slot of roster){
    const dow=new Date(slot.shift_date).getUTCDay();
    assert.notEqual(dow,0);
    if(slot.code==='001')assert.notEqual(dow,6);
    assert.equal(Date.parse(slot.shift_end)-Date.parse(slot.shift_start),8*3600000);
    assert.equal(slot.status,'Published');
  }
  assert.equal((await db.query('SELECT * FROM employee_shift_assignments')).length,2);
});
