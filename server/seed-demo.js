// Explicit, isolated demonstration database. Never runs against an existing file.
import {existsSync, mkdirSync, writeFileSync} from 'node:fs';
import {resolve, dirname} from 'node:path';
import {randomUUID} from 'node:crypto';
import {openDatabase} from './database.js';
import {hashPassword} from './security.js';

const path=resolve('.data/inattend-india-demo.db');
if(existsSync(path)) throw new Error('Demo database already exists; it has not been modified.');
mkdirSync(dirname(path),{recursive:true});
writeFileSync(path,'',{flag:'wx'});
const db=await openDatabase({provider:'sqlite',sqlitePath:path});
const now=new Date().toISOString(), company=randomUUID(),admin=randomUUID(),site=randomUUID();
await db.transaction(async q=>{
 await q('INSERT INTO companies(id,name,created_at) VALUES(?,?,?)',[company,'India Enterprise',now]);
 await q('INSERT INTO users(id,company_id,username,display_name,password_hash,role) VALUES(?,?,?,?,?,?)',[admin,company,'demo.admin','Administrator',hashPassword('Demo-India-2026!'),'admin']);
 for(const role of ['system_admin','hr_admin','attendance_admin','manager'])await q('INSERT INTO role_assignments(id,user_id,company_id,role,created_at,created_by) VALUES(?,?,?,?,?,?)',[randomUUID(),admin,company,role,now,admin]);
 await q('INSERT INTO sites(id,company_id,code,name,time_zone,status,created_at) VALUES(?,?,?,?,?,?,?)',[site,company,'BLR','Bengaluru','Asia/Kolkata','Active',now]);
 await q('INSERT INTO sites(id,company_id,code,name,time_zone,status,created_at) VALUES(?,?,?,?,?,?,?)',[randomUUID(),company,'PUN','Pune','Asia/Kolkata','Active',now]);
 await q('INSERT INTO leave_calendars(company_id,weekly_off_days) VALUES(?,?)',[company,'[0,6]']);
 const year=new Date().getUTCFullYear();
 for(const [date,name] of [[year+'-01-26','Republic Day'],[year+'-08-15','Independence Day'],[year+'-10-02','Gandhi Jayanti'],[year+'-12-25','Christmas Day']])await q('INSERT INTO leave_holidays(id,company_id,holiday_date,name) VALUES(?,?,?,?)',[randomUUID(),company,date,name]);
 const people=['Administrator','Ananya Sharma','Rahul Mehta','Priya Nair','Aarav Patel'];const employees=[];
 for(let i=0;i<people.length;i++){
  const id=randomUUID(),employment=randomUUID();employees.push(id);
  await q('INSERT INTO employees(id,company_id,employee_number,display_name,email,status,created_at) VALUES(?,?,?,?,?,?,?)',[id,company,'EMP-'+String(i+1).padStart(3,'0'),people[i],`demo${i+1}@example.invalid`,'Active',now]);
  await q('INSERT INTO employments(id,company_id,employee_id,start_date,created_at,created_by) VALUES(?,?,?,?,?,?)',[employment,company,id,`${year-1}-01-01`,now,admin]);
  await q('INSERT INTO employee_assignments(id,company_id,employee_id,employment_id,effective_from,site_id,created_at,created_by) VALUES(?,?,?,?,?,?,?,?)',[randomUUID(),company,id,employment,`${year-1}-01-01`,site,now,admin]);
  if(i===0)await q('INSERT INTO employee_accounts(user_id,company_id,employee_id) VALUES(?,?,?)',[admin,company,id]);
  else await q('INSERT INTO reporting_lines(employee_id,company_id,manager_employee_id) VALUES(?,?,?)',[id,company,employees[0]]);
  for(let n=1;n<=24;n++){const day=new Date(Date.now()-n*86400000),dow=day.getUTCDay();if(dow===0||dow===6)continue;const date=day.toISOString().slice(0,10);for(const [direction,hour] of [['IN','03:30:00'],['OUT','12:00:00']])await q('INSERT INTO punches(id,company_id,employee_id,occurred_at,direction,source,created_at) VALUES(?,?,?,?,?,?,?)',[randomUUID(),company,id,`${date}T${hour}.000Z`,direction,'Demo',now])}
 }
 for(const [code,name,amount] of [['CL','Casual leave',8],['EL','Earned leave',12],['SL','Sick leave',6]]){
  const id=randomUUID();await q('INSERT INTO leave_types(id,company_id,code,name,paid,tracks_balance,annual_entitlement,accrual,status,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)',[id,company,code,name,1,1,amount,'none','Active',now]);
  for(const employee of employees)await q('INSERT INTO leave_ledger(id,company_id,employee_id,leave_type_id,entry_type,days,effective_date,reason,created_at,actor_id) VALUES(?,?,?,?,?,?,?,?,?,?)',[randomUUID(),company,employee,id,'credit',amount,`${year}-01-01`,'Sample opening balance',now,admin]);
 }
});
await db.close();
console.log('Created isolated India sample database:',path);
console.log('Demo sign-in: demo.admin / Demo-India-2026!');
