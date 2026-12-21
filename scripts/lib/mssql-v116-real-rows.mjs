// Synthetic records only; called from the marker-guarded v116 fixture.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import mssql from 'mssql';

export async function exerciseV116RealRows({q,execute,runtime,data}){
 const cs=data.companies, now=data.now, tenant=data.tenant;
 const ids=()=>[randomUUID(),randomUUID()];
 const specs=[];
 const add=(proc,table,key,insert,args=(id,c)=>[id,c])=>specs.push({proc,table,key,insert,args});
 const simple=(proc,table,sql,values)=>add(proc,table,'id',async(id,c,i)=>q(sql,values(id,c,i)));
 const createDevices=async()=>{const d=ids();for(let i=0;i<2;i++)await q('INSERT INTO devices(id,company_id,code,name,vendor,created_at) VALUES(?,?,?,?,?,?)',[d[i],cs[i],`DEV-${d[i]}`, 'Fixture','test',now]);return d};
 const devices=await createDevices();
 add('inattend_scoped_revoke_device_credential','device_credentials','device_id',async(id,c)=>q('INSERT INTO device_credentials(device_id,company_id,token_hash,created_at) VALUES(?,?,?,?)',[id,c,id,now]));
 specs.at(-1).keys=devices;
 add('inattend_scoped_delete_user_mfa','user_mfa','user_id',async(id,c)=>q('INSERT INTO user_mfa(user_id,company_id,secret_base32,enabled,updated_at) VALUES(?,?,?,0,?)',[id,c,'fixture',now]));
 specs.at(-1).keys=[data.users[0],data.users[2]];
 const channels=ids(),assets=ids();
 for(let i=0;i<2;i++){
  await q('INSERT INTO alert_channels(id,company_id,name,kind,config_json,created_by,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)',[channels[i],cs[i],`channel-${channels[i]}`,'email','{}','fixture',now,now]);
  await q('INSERT INTO company_assets(id,company_id,asset_tag,category,name,created_at,updated_at) VALUES(?,?,?,?,?,?,?)',[assets[i],cs[i],`asset-${assets[i]}`,'Laptop','Fixture',now,now]);
 }
 add('inattend_scoped_delete_alert_deliveries','alert_deliveries','channel_id',async(id,c,i)=>q('INSERT INTO alert_deliveries(id,company_id,channel_id,event_type,status,created_at) VALUES(?,?,?,?,?,?)',[randomUUID(),c,id,'fixture','pending',now]));specs.at(-1).keys=channels;
 add('inattend_scoped_delete_alert_rules_by_channel','alert_rules','channel_id',async(id,c)=>q('INSERT INTO alert_rules(id,company_id,channel_id,event_type,created_by,created_at) VALUES(?,?,?,?,?,?)',[randomUUID(),c,id,'fixture','fixture',now]));specs.at(-1).keys=channels;
 simple('inattend_scoped_delete_alert_rule','alert_rules','INSERT INTO alert_rules(id,company_id,channel_id,event_type,created_by,created_at) VALUES(?,?,?,?,?,?)',(id,c,i)=>[id,c,channels[i],'fixture','fixture',now]);
 simple('inattend_scoped_delete_alert_channel','alert_channels','INSERT INTO alert_channels(id,company_id,name,kind,config_json,created_by,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)',(id,c)=>[id,c,`channel-${id}`,'email','{}','fixture',now,now]);
 add('inattend_scoped_delete_asset_events','asset_events','asset_id',async(id,c)=>q('INSERT INTO asset_events(id,company_id,asset_id,event_type,occurred_at) VALUES(?,?,?,?,?)',[randomUUID(),c,id,'fixture',now]));specs.at(-1).keys=assets;
 simple('inattend_scoped_delete_company_asset','company_assets','INSERT INTO company_assets(id,company_id,asset_tag,category,name,created_at,updated_at) VALUES(?,?,?,?,?,?,?)',(id,c)=>[id,c,`asset-${id}`,'Laptop','Fixture',now,now]);
 simple('inattend_scoped_delete_leave_type','leave_types','INSERT INTO leave_types(id,company_id,code,name,paid,tracks_balance,accrual,status,created_at) VALUES(?,?,?,?,?,?,?,?,?)',(id,c,i)=>[id,c,`T${i}`, 'Fixture',1,0,'none','Active',now]);
 simple('inattend_scoped_delete_import_mapping_profile','import_mapping_profiles','INSERT INTO import_mapping_profiles(id,company_id,name,dataset_type,mapping_json,created_by,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)',(id,c)=>[id,c,`profile-${id}`,'employees','{}','fixture',now,now]);
 const siteIds=ids();for(let i=0;i<2;i++)await q('INSERT INTO sites(id,company_id,code,name,time_zone,status,created_at) VALUES(?,?,?,?,?,?,?)',[siteIds[i],cs[i],`Z${i}`,'Fixture','UTC','Active',now]);
 add('inattend_scoped_delete_site_time_zones','site_time_zones','site_id',async(id,c)=>q('INSERT INTO site_time_zones(id,company_id,site_id,effective_from,time_zone,recorded_at,recorded_by) VALUES(?,?,?,?,?,?,?)',[randomUUID(),c,id,'2020-01-01','UTC',now,'fixture']));specs.at(-1).keys=siteIds;
 simple('inattend_scoped_delete_site','sites','INSERT INTO sites(id,company_id,code,name,time_zone,status,created_at) VALUES(?,?,?,?,?,?,?)',(id,c,i)=>[id,c,`D${i}`,'Fixture','UTC','Active',now]);
 simple('inattend_scoped_delete_org_master','org_masters','INSERT INTO org_masters(id,company_id,kind,code,name,status,created_at) VALUES(?,?,?,?,?,?,?)',(id,c,i)=>[id,c,'department',`D${i}`,'Fixture','Active',now]);
 add('inattend_scoped_delete_reporting_line','reporting_lines','employee_id',async(id,c,i)=>q('INSERT INTO reporting_lines(employee_id,company_id,manager_employee_id) VALUES(?,?,?)',[id,c,i?data.employees[2]:data.employees[1]]));specs.at(-1).keys=[data.employees[0],data.employees[2]];
 simple('inattend_scoped_delete_payroll_export_template','payroll_export_templates','INSERT INTO payroll_export_templates(id,company_id,name,columns_json,created_at,updated_at,created_by) VALUES(?,?,?,?,?,?,?)',(id,c)=>[id,c,`template-${id}`,'[]',now,now,'fixture']);
 add('inattend_scoped_delete_pt_state_slabs','pt_state_slabs','state_code',async(id,c)=>q('INSERT INTO pt_state_slabs(id,company_id,state_code,updated_at) VALUES(?,?,?,?)',[randomUUID(),c,id,now]));specs.at(-1).keys=['QA','QB'];
 simple('inattend_scoped_delete_salary_component','salary_components','INSERT INTO salary_components(id,company_id,code,name,category,calc_type,created_at) VALUES(?,?,?,?,?,?,?)',(id,c,i)=>[id,c,`C${i}`,'Fixture','earning','fixed',now]);
 simple('inattend_scoped_delete_salary_template','salary_templates','INSERT INTO salary_templates(id,company_id,code,name,components_json,created_at,created_by) VALUES(?,?,?,?,?,?,?)',(id,c,i)=>[id,c,`S${i}`,'Fixture','[]',now,'fixture']);
 simple('inattend_scoped_delete_company_ip_allowlist','company_ip_allowlist','INSERT INTO company_ip_allowlist(id,company_id,label,cidr_or_ip,created_by,created_at) VALUES(?,?,?,?,?,?)',(id,c)=>[id,c,'fixture','192.0.2.1','fixture',now]);
 simple('inattend_scoped_delete_shift_master','shift_masters','INSERT INTO shift_masters(id,company_id,code,name,start_time,end_time,created_at,created_by) VALUES(?,?,?,?,?,?,?,?)',(id,c,i)=>[id,c,`SH${i}`,'Fixture','09:00','17:00',now,'fixture']);
 simple('inattend_scoped_delete_company_announcement','company_announcements','INSERT INTO company_announcements(id,company_id,title,body,created_by,created_at) VALUES(?,?,?,?,?,?)',(id,c)=>[id,c,'Fixture','Fixture','fixture',now]);
 add('inattend_scoped_delete_external_code_mapping','external_code_mappings','id',async(id,c)=>q('INSERT INTO external_code_mappings(id,tenant_id,company_id,external_source,category,external_code,internal_code,updated_at) VALUES(?,?,?,?,?,?,?,?)',[id,tenant,c,'fixture','employee',id,id,now]),(id,c)=>[id,tenant,c]);
 add('inattend_scoped_delete_integration_connection','integration_connections','id',async(id,c)=>q('INSERT INTO integration_connections(id,tenant_id,company_id,name,external_source,created_at,updated_at) VALUES(?,?,?,?,?,?,?)',[id,tenant,c,`connection-${id}`,'fixture',now,now]),(id,c)=>[id,tenant,c]);
 const passed=[];
 for(const spec of specs){
  const keys=spec.keys||ids();
  for(let i=0;i<2;i++)await spec.insert(keys[i],cs[i],i);
  const count=async(i)=>Number((await q(`SELECT COUNT(*) n FROM ${spec.table} WHERE ${spec.key}=? AND company_id=?`,[keys[i],cs[i]]))[0].n);
  assert.equal(await count(0),1,spec.proc);assert.equal(await count(1),1,spec.proc);
  const tx=new mssql.Transaction(runtime);await tx.begin();
  try{
   const run=async(k)=>{const a=spec.args(k,cs[0]);return execute(tx,`EXEC dbo.[${spec.proc}] ${a.map(()=>'?').join(',')}`,a)};
   assert.equal(Number((await run(keys[1]))[0].deleted_count),0,`${spec.proc} other company`);
   assert.equal(Number((await run(keys[0]))[0].deleted_count),1,`${spec.proc} same company`);
  }finally{await tx.rollback()}
  assert.equal(await count(0),1,`${spec.proc} rollback`);assert.equal(await count(1),1,`${spec.proc} cross-company`);
  passed.push(spec.proc);
 }
 return passed;
}
