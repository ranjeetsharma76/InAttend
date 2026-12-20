// Exercises shared scope calculations on a migrated disposable SQL Server DB.
// This does not test HTTP route authorization or database RLS.
import {randomUUID} from 'node:crypto';
import {translateSqlForProvider} from '../../server/db-dialect.js';
import {assertEmployeeSiteRange,assertEmployeeSiteInstant} from '../../server/site-scope.js';
import {assertPartialP0Identity} from './mssql-p0-intent.mjs';

export async function runP0SiteScopeSmoke({intent,observed,passwords,driver}){
 assertPartialP0Identity(intent,observed);
 const keys=['migration','runtime'];
 if(!driver?.ConnectionPool||!driver?.Transaction||!driver?.Request||keys.some(key=>typeof passwords?.[key]!=='string'||!/^T[a-f0-9]{40}!a9$/.test(passwords[key])))throw new Error('Invalid fixture site-scope connection.');
 const pools=keys.map(key=>new driver.ConnectionPool({server:'127.0.0.1',database:intent.names.database,user:intent.names[key],password:passwords[key],options:{encrypt:true,trustServerCertificate:true},pool:{min:0,max:1}}));
 const guard=key=>`IF CONVERT(nvarchar(128),SERVERPROPERTY('ServerName'))<>N'${intent.server}' OR DB_NAME()<>N'${intent.names.database}' OR DB_ID()<>${observed.databaseId} OR SUSER_SID()<>${intent.loginSids[key]} THROW 51000,'Fixture identity mismatch',1; IF NOT EXISTS(SELECT 1 FROM sys.extended_properties WHERE class=0 AND name=N'inattend_p0_marker' AND CONVERT(nvarchar(128),value)=N'${intent.marker}') THROW 51000,'Fixture marker mismatch',1;`;
 const transaction=async(index,fn)=>{const tx=new driver.Transaction(pools[index]);await tx.begin();try{await new driver.Request(tx).query(guard(keys[index]));const q=async(text,args=[])=>{const request=new driver.Request(tx);args.forEach((value,i)=>request.input(`p${i}`,value??null));const result=await request.query(translateSqlForProvider('mssql',text));return result.recordset||[]};const result=await fn(q);await tx.commit();return result}catch(error){try{await tx.rollback()}catch{}throw error}};
 const company=randomUUID(),otherCompany=randomUUID(),siteA=randomUUID(),siteB=randomUUID(),otherSite=randomUUID(),transfer=randomUUID(),overlap=randomUUID(),missing=randomUUID(),history=randomUUID(),foreign=randomUUID(),now=new Date().toISOString();
 const denied=async fn=>{try{await fn()}catch(error){if(error.status===404)return;throw error}throw new Error('Out-of-scope site check was unexpectedly permitted.')};
 try{
  for(const pool of pools)await pool.connect();
  await transaction(0,async q=>{
   for(const [id,name] of [[company,'Fixture A'],[otherCompany,'Fixture B']])await q('INSERT INTO companies(id,name,created_at) VALUES(?,?,?)',[id,name,now]);
   for(const [id,c,code] of [[siteA,company,'A'],[siteB,company,'B'],[otherSite,otherCompany,'C']])await q('INSERT INTO sites(id,company_id,code,name,time_zone,status,created_at) VALUES(?,?,?,?,?,?,?)',[id,c,code,code,'Asia/Kolkata','Active',now]);
   const employments=new Map();let index=0;
   for(const [id,c] of [[transfer,company],[overlap,company],[missing,company],[history,company],[foreign,otherCompany]]){const emp=randomUUID(),code=`P0-${++index}`;employments.set(id,emp);await q('INSERT INTO employees(id,company_id,employee_number,display_name,email,status,created_at) VALUES(?,?,?,?,?,?,?)',[id,c,code,code,`${code}@example.invalid`,'Active',now]);await q('INSERT INTO employments(id,company_id,employee_id,start_date,created_at,created_by) VALUES(?,?,?,?,?,?)',[emp,c,id,'2026-01-01',now,'fixture']);}
   for(const [employee,c,site,from,to] of [[transfer,company,siteA,'2026-01-01','2026-01-15'],[transfer,company,siteB,'2026-01-16',null],[overlap,company,siteA,'2026-01-01',null],[overlap,company,siteB,'2026-01-01',null],[history,company,siteA,'2026-01-01',null],[foreign,otherCompany,otherSite,'2026-01-01',null]])await q('INSERT INTO employee_assignments(id,company_id,employee_id,employment_id,effective_from,effective_to,site_id,created_at,created_by) VALUES(?,?,?,?,?,?,?,?,?)',[randomUUID(),c,employee,employments.get(employee),from,to,site,now,'fixture']);
   await q('INSERT INTO site_time_zones(id,company_id,site_id,effective_from,time_zone,recorded_at,recorded_by) VALUES(?,?,?,?,?,?,?)',[randomUUID(),company,siteA,'2026-01-01','America/Los_Angeles',now,'fixture']);
   for(const table of ['employee_assignments','sites','site_time_zones'])await q(`GRANT SELECT ON dbo.[${table}] TO [${intent.names.runtime}]`);
  });
  await transaction(1,async q=>{
   await assertEmployeeSiteRange(q,company,transfer,'2026-01-01','2026-01-15',[siteA]);
   await assertEmployeeSiteRange(q,company,transfer,'2026-01-16','2026-01-20',[siteB]);
   await denied(()=>assertEmployeeSiteRange(q,company,transfer,'2026-01-15','2026-01-16',[siteA]));
   await denied(()=>assertEmployeeSiteRange(q,company,overlap,'2026-01-02','2026-01-02',[siteA]));
   await denied(()=>assertEmployeeSiteRange(q,company,missing,'2026-01-02','2026-01-02',[siteA]));
   await denied(()=>assertEmployeeSiteRange(q,company,foreign,'2026-01-02','2026-01-02',[siteA]));
   const day=await assertEmployeeSiteInstant(q,company,history,'2026-01-16T02:00:00.000Z',[siteA],{useShifts:false});if(day!=='2026-01-15')throw new Error('Historical fixture timezone was not respected.');
  });
  return {siteTransfers:true,ambiguousAssignmentsDenied:true,missingAssignmentsDenied:true,crossCompanyDenied:true,historicalTimezone:true};
 }finally{for(const pool of pools.reverse())await pool.close()}
}
