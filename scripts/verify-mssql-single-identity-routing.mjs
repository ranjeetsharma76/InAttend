// Disposable single-login routing exercise. Never targets an application database.
import assert from 'node:assert/strict';
import {unlink} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {randomUUID,createHash} from 'node:crypto';
import mssql from 'mssql';
import {translateSqlForProvider} from '../server/db-dialect.js';
import {createScopedTransaction} from '../server/db-tenant-scope.js';
import {createSingleIdentityCompanyResolver} from '../server/mssql-single-identity-routing.js';
import {listCompanyMappingsScoped} from '../server/modules/integrations/companyMappingReadService.js';
import {writeSingleIdentityMapping} from '../server/modules/integrations/singleIdentityMappingWrite.js';
import {loadExternalCodeLookup} from '../server/modules/integrations/codeMappingsHelper.js';
import {listCompanyConnections,getCompanyConnection,writeCompanyConnection} from '../server/modules/integrations/companyIntegrationConnectionsService.js';
import {loadCompanyIntegrationHistory} from '../server/modules/integrations/companyIntegrationHistoryService.js';
import {readCompanyDlq} from '../server/modules/integrations/companyDlqReadService.js';
import {changeIntegrationArchive} from '../server/modules/integrations/archiveService.js';
import {recordCompanySealedExport,listOpenDlqCandidates,getCompanySyncRun,dismissCompanyDlqItem,recordCompanyDlqRetryItem} from '../server/modules/integrations/companyDlqAndExportOpsService.js';
import {runConnectionInboundSync} from '../server/modules/integrations/sftpSyncEngine.js';
import {createInMemorySftpStore} from '../server/modules/integrations/sftpTransport.js';
import {requestScopedDb} from '../server/db-scoped-view.js';
import {openDatabase} from '../server/database.js';
import {generateSealedExportPackage} from '../server/modules/integrations/exportTemplates.js';
import {buildSingleIdentityGrantPlan} from '../server/setup-mssql-single-identity.js';
import {newFixtureNames} from './lib/mssql-p0-harness.mjs';
import {createLocalP0Adapter} from './lib/mssql-p0-local-adapter.mjs';
import {runP0Attempt} from './lib/mssql-p0-attempt.mjs';
import {migrateP0Fixture} from './lib/mssql-p0-migrate.mjs';
import {seedAccessFixture} from './lib/mssql-single-org-access-fixture.mjs';

const [server,scratch]=process.argv.slice(2);if(!server||!scratch)throw Error('Verified server and owned fixture directory required.');
const directory=resolve(scratch),names=newFixtureNames(),intentPath=join(directory,`${names.database}.intent.json`);
const adapter=createLocalP0Adapter({scratch:{directory,sentinel:join(directory,'sentinel.txt')}});
const result=await runP0Attempt({names,server,intentPath,minFreeBytes:192*1024*1024,adapter,allowIdleMasterSessions:true,exercise:async fixture=>{
 await migrateP0Fixture({...fixture,driver:mssql});
 const admin=await new mssql.ConnectionPool({server:'127.0.0.1',database:names.database,user:names.migration,password:fixture.passwords.migration,options:{encrypt:true,trustServerCertificate:true},pool:{min:0,max:1}}).connect();
 const guard=`IF CONVERT(nvarchar(128),SERVERPROPERTY('ServerName'))<>N'${server}' OR DB_NAME()<>N'${names.database}' OR DB_ID()<>${fixture.observed.databaseId} OR NOT EXISTS(SELECT 1 FROM sys.extended_properties WHERE class=0 AND name=N'inattend_p0_marker' AND CONVERT(nvarchar(128),value)=N'${fixture.intent.marker}') THROW 51000,'Fixture identity mismatch',1;`;
 const execute=async(connection,sql,args=[])=>{const request=connection.request();args.forEach((v,i)=>request.input(`p${i}`,v));return (await request.query(`${guard}\n${translateSqlForProvider('mssql',sql)}`)).recordset||[]};
 const q=(sql,args)=>execute(admin,sql,args),pools=new Map();
 try{
  const data=await seedAccessFixture(q,names),[a,b]=data.companies;
  const grants=buildSingleIdentityGrantPlan().map(entry=>{const [permission,object]=entry.split(':');return `IF OBJECT_ID(N'${object}') IS NOT NULL GRANT ${permission} ON OBJECT::${object} TO [${names.runtime}];`}).join('\n');
  await q(grants);
  await q(`GRANT EXECUTE ON dbo.inattend_single_identity_tenant_lookup TO [${names.runtime}]`);
  await q(`GRANT SELECT,INSERT,UPDATE ON dbo.integration_sync_runs TO [${names.runtime}]`);
  await q(`GRANT SELECT,INSERT,UPDATE ON dbo.integration_connections TO [${names.runtime}]`);
  await q(`GRANT SELECT,INSERT ON dbo.sealed_export_runs TO [${names.runtime}]`);
  await q(`GRANT SELECT,INSERT,UPDATE ON dbo.integration_dlq TO [${names.runtime}]`);
  await q(`GRANT SELECT ON dbo.custom_field_definitions TO [${names.runtime}]`);
  await q(`GRANT SELECT ON dbo.schema_migrations TO [${names.runtime}]`);
  for(const table of ['payroll_period_drafts','payroll_reconciliation','payroll_sealed_snapshots'])await q(`GRANT SELECT ON dbo.[${table}] TO [${names.runtime}]`);
  await q(`GRANT INSERT ON dbo.integration_archive_events TO [${names.runtime}]`);
  await q(`GRANT UPDATE ON dbo.role_assignments TO [${names.runtime}]`);
  await q(`GRANT SELECT,INSERT,UPDATE ON dbo.external_code_mappings TO [${names.runtime}]`);
  const ids=[];
  for(const company of [a,b]){const id=randomUUID();ids.push(id);await q('INSERT INTO integration_sync_runs(id,company_id,tenant_id,dataset_type,import_mode,source_system,source_checksum_sha256,audit_note,created_by,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)',[id,company,data.tenant,'EMPLOYEES','LIVE','GENERIC',randomUUID(),'fixture',data.users[0],data.now])}
  const dlqIds=[];for(const [i,company] of [a,b].entries()){const id=randomUUID();dlqIds.push(id);await q('INSERT INTO integration_dlq(id,company_id,sync_run_id,row_number,error_code,error_message,raw_row_json,created_at) VALUES(?,?,?,?,?,?,?,?)',[id,company,ids[i],1,'UNMAPPED_SITE','missing','{}',data.now])}
  const mappings=[];
  for(const [i,company] of [a,b].entries()){const id=randomUUID();mappings.push(id);await q('INSERT INTO external_code_mappings(id,tenant_id,company_id,external_source,category,external_code,internal_code,is_active,row_version,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?)',[id,data.tenant,company,'GENERIC','SITE',`external${i}`,`internal${i}`,1,1,data.now])}
  const connections=[];
  for(const [i,company] of [a,b].entries()){const id=randomUUID();connections.push(id);await q('INSERT INTO integration_connections(id,tenant_id,company_id,name,external_source,secret_ciphertext,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)',[id,data.tenant,company,`connection${i}`,'GENERIC','encrypted-fixture',data.now,data.now])}
  const config={server:'127.0.0.1',database:names.database,user:names.runtime,password:fixture.passwords.runtime,options:{encrypt:true,trustServerCertificate:true},pool:{min:0,max:1}};
  const unassigned=randomUUID();await q('INSERT INTO companies(id,name,created_at) VALUES(?,?,?)',[unassigned,'Unassigned fixture',data.now]);
  const appDb=await openDatabase({provider:'mssql',url:config,schemaMode:'verify',trustedTenantRouting:true,singleIdentityCompanyIds:[a]});
  try{await appDb.refreshCompanyInventory({force:true});assert.deepEqual(new Set(appDb.configuredCompanyIds()),new Set([a,b]));}finally{await appDb.close()}
  const resolver=createSingleIdentityCompanyResolver({connection:config,companyIds:[a,b]});
  const poolFor=async(_config,company)=>{if(!pools.has(company))pools.set(company,await new mssql.ConnectionPool(config).connect());return pools.get(company)};
  const scoped=createScopedTransaction({provider:'mssql',connectionConfig:config,resolveCompanyConnection:resolver,driver:mssql,mssqlPoolFor:poolFor,execute,singleIdentityRouting:true});
  for(const [i,company] of [a,b].entries()){
   const identity={company_id:company,companies:[a,b],tenant_id:data.tenant};
   const rows=await scoped(identity,query=>query('SELECT id,company_id FROM dbo.integration_sync_runs WHERE tenant_id=? AND company_id=?',[data.tenant,company]));
   assert.equal(rows.length,1);assert.equal(rows[0].id,ids[i]);assert.equal(rows[0].company_id,company);
   const result=await listCompanyMappingsScoped({db:{provider:'mssql',schemaVersion:136,singleIdentityRouting:true,scopedTransaction:scoped},user:identity,query:{search:`external${i}`}});
   assert.equal(result.total,1);assert.equal(result.mappings[0].id,mappings[i]);
   const appDb={provider:'mssql',schemaVersion:136,singleIdentityRouting:true,scopedTransaction:scoped};
   const list=await listCompanyConnections({db:appDb,user:identity});assert.equal(list.length,1);assert.equal(list[0].id,connections[i]);assert.equal(Number(list[0].has_secret),1);assert.equal(list[0].secret_ciphertext,undefined);
   assert.equal(await getCompanyConnection({db:appDb,user:identity,id:connections[1-i]}),null);
   const history=await loadCompanyIntegrationHistory({db:appDb,user:identity});assert.equal(history.inbound.length,1);assert.equal(history.inbound[0].id,ids[i]);
   const queue=await readCompanyDlq({db:appDb,user:identity,status:'OPEN',errorCode:'UNMAPPED_SITE'});assert.equal(queue.length,1);assert.equal(queue[0].id,dlqIds[i]);
   const csv=await readCompanyDlq({db:appDb,user:identity,exportRows:true});assert.equal(csv.length,1);assert.equal(csv[0].sync_run_id,ids[i]);
  }
  await assert.rejects(scoped({company_id:b,companies:[a]},async()=>{}),/authorization/i);
  await assert.rejects(scoped({company_id:a,companies:[a,b],tenant_id:randomUUID()},async()=>{}),/tenant/i);
  const db={provider:'mssql',schemaVersion:137,singleIdentityRouting:true,scopedTransaction:scoped,configuredCompanyIds:()=>[a,b]};
  const user={id:data.users[0],company_id:a,companies:[a],tenant_id:data.tenant};
  const sessionTokenHash='a'.repeat(64),expires=new Date(Date.now()+600000).toISOString();
  await q('INSERT INTO sessions(token_hash,user_id,company_id,expires_at,session_id,created_at,last_seen_at) VALUES(?,?,?,?,?,?,?)',[sessionTokenHash,user.id,a,expires,randomUUID(),data.now,data.now]);
  const audit=(query,actor,action,target)=>query('INSERT INTO audit_events(id,company_id,actor_id,action,target_id,occurred_at) VALUES(?,?,?,?,?,?)',[randomUUID(),actor.company_id,actor.id,action,target,new Date().toISOString()]);
  const input={scope:'company',externalSource:'GENERIC',category:'SITE',externalCode:'added',internalCode:'first',isActive:true};
  const created=await writeSingleIdentityMapping({db,user,input,audit,sessionTokenHash});
  const updated=await writeSingleIdentityMapping({db,user,input:{...input,internalCode:'second',rowVersion:1},id:created.id,audit,sessionTokenHash});assert.equal(updated.rowVersion,2);
  await assert.rejects(writeSingleIdentityMapping({db,user,input:{...input,rowVersion:1},id:created.id,audit,sessionTokenHash}),/another administrator/);
  await assert.rejects(writeSingleIdentityMapping({db,user,input:{...input,rowVersion:1},id:mappings[1],audit,sessionTokenHash}),/not found/i);
  await assert.rejects(writeSingleIdentityMapping({db,user,input,audit,sessionTokenHash:'b'.repeat(64)}),/session/i);
  const lookup=await scoped(user,query=>loadExternalCodeLookup(query,data.tenant,a,db));assert.equal(lookup.extToInt.get('GENERIC|SITE|added'),'second');
  const events=await q('SELECT actor_id,company_id,action FROM audit_events WHERE target_id=? ORDER BY occurred_at',[created.id]);assert.equal(events.length,2);assert.ok(events.every(e=>e.actor_id===user.id&&e.company_id===a));
  const fields={name:'created connection',externalSource:'GENERIC',direction:'INBOUND',transport:'SFTP',host:'example.invalid',port:22,username:'fixture',authMethod:'PASSWORD',secretCiphertext:'encrypted',requireReadyMarker:true,pgpEnabled:false,expectedIntervalMinutes:1440,isEnabled:true};
  const connectionId=randomUUID();
  await writeCompanyConnection({db,user,sessionTokenHash,id:connectionId,expectedVersion:0,fields});
  const updatedConnection=await writeCompanyConnection({db,user,sessionTokenHash,id:connectionId,expectedVersion:1,fields:{...fields,name:'changed',secretCiphertext:null}});assert.equal(updatedConnection.rowVersion,2);
  const saved=await getCompanyConnection({db,user,id:connectionId});assert.equal(saved.secret_ciphertext,'encrypted');
  await assert.rejects(writeCompanyConnection({db,user,sessionTokenHash,id:connectionId,expectedVersion:1,fields}),/modified elsewhere/);
  await assert.rejects(writeCompanyConnection({db,user,sessionTokenHash:'b'.repeat(64),id:randomUUID(),expectedVersion:0,fields}),/session/i);
  await assert.rejects(writeCompanyConnection({db,user,sessionTokenHash,id:connections[1],expectedVersion:1,fields}),/not found/i);
  const connectionEvents=await q('SELECT actor_id,company_id FROM audit_events WHERE target_id=?',[connectionId]);assert.equal(connectionEvents.length,2);assert.ok(connectionEvents.every(e=>e.actor_id===user.id&&e.company_id===a));
  const switched={...user,company_id:b,companies:[a,b]};
  const switchedMap=await writeSingleIdentityMapping({db,user:switched,input:{...input,externalCode:'switched'},audit,sessionTokenHash});assert.equal(switchedMap.companyId,b);
  const switchedConn=randomUUID();await writeCompanyConnection({db,user:switched,sessionTokenHash,id:switchedConn,expectedVersion:0,fields});
  assert.equal((await getCompanyConnection({db,user:switched,id:switchedConn})).company_id,b);
  await assert.rejects(writeCompanyConnection({db,user:{...switched,id:data.users[2]},sessionTokenHash,id:randomUUID(),expectedVersion:0,fields}),/session/i);
  for(const [kind,id] of [['mapping',created.id],['connection',connectionId]]){
   const invoke=(restore,rowVersion,overrides={})=>changeIntegrationArchive({db,user,sessionTokenHash,id,kind,restore,body:{rowVersion,reason:'fixture archive test'},audit,...overrides});
   assert.equal((await invoke(false,2)).rowVersion,3);
   await assert.rejects(invoke(true,2),/changed/i);
   await assert.rejects(invoke(true,3,{sessionTokenHash:'b'.repeat(64)}),/session/i);
   assert.equal((await invoke(true,3)).rowVersion,4);
   const log=await q('SELECT actor_id,company_id,action FROM integration_archive_events WHERE record_id=?',[id]);
   assert.equal(log.length,2);assert.ok(log.every(e=>e.actor_id===user.id&&e.company_id===a));
  }
  await assert.rejects(changeIntegrationArchive({db,user,sessionTokenHash,id:mappings[1],kind:'mapping',restore:false,body:{rowVersion:1,reason:'wrong company'},audit}),/not found/i);
  const sharedMapping=randomUUID(),sharedConnection=randomUUID();
  await q('INSERT INTO external_code_mappings(id,tenant_id,company_id,external_source,category,external_code,internal_code,is_active,row_version,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?)',[sharedMapping,data.tenant,null,'GENERIC','SITE','shared','global',1,1,data.now]);
  await q('INSERT INTO integration_connections(id,tenant_id,company_id,name,external_source,created_at,updated_at) VALUES(?,?,?,?,?,?,?)',[sharedConnection,data.tenant,null,'Shared fixture','GENERIC',data.now,data.now]);
  const orgAction=(id,kind,restore,rowVersion,who=user)=>changeIntegrationArchive({db,user:who,sessionTokenHash,id,kind,restore,body:{rowVersion,reason:'organization fixture'},audit});
  await assert.rejects(orgAction(sharedMapping,'mapping',false,1),/administrator/i);
  for(const company of [a,b])await q('INSERT INTO role_assignments(id,user_id,company_id,role,created_at,created_by) VALUES(?,?,?,?,?,?)',[randomUUID(),user.id,company,'system_admin',data.now,user.id]);
  const orgAdmin={...user,companies:[a,b]};
  for(const [id,kind] of [[sharedMapping,'mapping'],[sharedConnection,'connection']]){
   assert.equal((await orgAction(id,kind,false,1,orgAdmin)).rowVersion,2);
   assert.equal((await orgAction(id,kind,true,2,orgAdmin)).rowVersion,3);
   const logs=await q('SELECT actor_id,company_id FROM integration_archive_events WHERE record_id=?',[id]);assert.equal(logs.length,2);assert.ok(logs.every(x=>x.actor_id===user.id&&x.company_id===a));
  }
  const draft=randomUUID(),evidence=randomUUID(),calculation=randomUUID(),snapshot=randomUUID();
  const payload=JSON.stringify({calculation:{records:[{employeeId:data.employees[0],employeeNumber:'E0',payableDays:30}]}}),hash=createHash('sha256').update(payload).digest('hex');
  await q('INSERT INTO payroll_period_drafts(id,company_id,period,created_at,created_by) VALUES(?,?,?,?,?)',[draft,a,'2026-01',data.now,user.id]);
  await q('INSERT INTO payroll_evidence_snapshots(id,company_id,draft_id,created_at,created_by,payload,sha256) VALUES(?,?,?,?,?,?,?)',[evidence,a,draft,data.now,user.id,'{}',hash]);
  await q('INSERT INTO payroll_calculation_versions(id,company_id,draft_id,version,payload,sha256,created_at,created_by) VALUES(?,?,?,?,?,?,?,?)',[calculation,a,draft,1,payload,hash,data.now,user.id]);
  await q('INSERT INTO payroll_sealed_snapshots(id,company_id,draft_id,version,calculation_version_id,evidence_snapshot_id,payload,sha256,sealed_at,sealed_by,reason) VALUES(?,?,?,?,?,?,?,?,?,?,?)',[snapshot,a,draft,1,calculation,evidence,payload,hash,data.now,user.id,'fixture']);
  await q('INSERT INTO payroll_reconciliation(draft_id,company_id,state,changed_at,changed_by) VALUES(?,?,?,?,?)',[draft,a,'Sealed',data.now,user.id]);
  const pkg=await scoped(user,query=>generateSealedExportPackage(query,user,{periodKey:'2026-01',templateType:'PAYROLL_LOP_SUMMARY'},db));assert.equal(pkg.rowCount,1);
  await assert.rejects(scoped(switched,query=>generateSealedExportPackage(query,switched,{periodKey:'2026-01',templateType:'PAYROLL_LOP_SUMMARY'},db)),/not found/i);
  const exportId=randomUUID();
  await recordCompanySealedExport({db,user,sessionTokenHash,exportId,pkg,deliveredTransport:'MANUAL_DOWNLOAD',deliveryStatus:'READY'});
  assert.equal((await q('SELECT id FROM sealed_export_runs WHERE id=? AND company_id=? AND exported_by=?',[exportId,a,user.id])).length,1);
  await assert.rejects(recordCompanySealedExport({db,user,sessionTokenHash:'b'.repeat(64),exportId:randomUUID(),pkg,deliveredTransport:'MANUAL_DOWNLOAD',deliveryStatus:'READY'}),/session/i);
  const remote=createInMemorySftpStore();remote.seedFile('/inbound','invalid.csv','employee_number,work_email,full_name\nBAD,invalid,Fixture\n');remote.seedFile('/inbound','invalid.csv.ready','ready');
  const activeConnection=await getCompanyConnection({db,user,id:connectionId});
  const synced=await runConnectionInboundSync(requestScopedDb(db,user),user,activeConnection,{mockStore:remote,auditFn:audit});
  assert.equal(synced.processedFiles,1);assert.equal(synced.runs[0].dlqCount,1);
  const stored=await q('SELECT id FROM integration_dlq WHERE company_id=? AND sync_run_id=?',[a,synced.runs[0].batchId]);assert.equal(stored.length,1);
  const candidates=await listOpenDlqCandidates({db,user,syncRunId:synced.runs[0].batchId});assert.equal(candidates.length,1);assert.equal(candidates[0].id,stored[0].id);
  const run=await scoped(user,query=>getCompanySyncRun(query,{tenant:data.tenant,company:a,runId:synced.runs[0].batchId,singleIdentityRouting:true}));assert.equal(run.id,synced.runs[0].batchId);
  const now=new Date().toISOString(),retry={sessionTokenHash,tenant:data.tenant,company:a,actor:user.id,id:stored[0].id,now,singleIdentityRouting:true};
  await scoped(user,query=>recordCompanyDlqRetryItem(query,{...retry,resolved:false,errorCode:'INVALID_EMAIL',errorMessage:'Still invalid'}));
  assert.equal((await scoped(user,query=>recordCompanyDlqRetryItem(query,{...retry,resolved:true}))).openCount,0);
  await assert.rejects(dismissCompanyDlqItem({db,user,sessionTokenHash,id:dlqIds[1],reason:'wrong company'}),/not found/i);
  assert.equal((await dismissCompanyDlqItem({db,user,sessionTokenHash,id:dlqIds[0],reason:'fixture reviewed'})).openCount,0);
  await assert.rejects(dismissCompanyDlqItem({db,user,sessionTokenHash,id:dlqIds[0],reason:'already reviewed'}),/not found/i);
  remote.seedFile('/inbound','duplicate.csv','employee_number,work_email,full_name\nBAD,invalid,Fixture\n');remote.seedFile('/inbound','duplicate.csv.ready','ready');
  assert.equal((await runConnectionInboundSync(requestScopedDb(db,user),user,activeConnection,{mockStore:remote,auditFn:audit})).skippedDuplicates,1);
  remote.seedFile('/inbound','valid.csv','employee_number,work_email,full_name,hire_date\nNEW100,new.person@example.invalid,New Fixture Person,2020-01-01\n');remote.seedFile('/inbound','valid.csv.ready','ready');
  const imported=await runConnectionInboundSync(requestScopedDb(db,user),user,activeConnection,{mockStore:remote,auditFn:audit});
  assert.equal(imported.processedFiles,1);assert.equal(imported.runs[0].createdCount,1);assert.equal(imported.runs[0].dlqCount,0);
  const employeeRows=await q('SELECT id FROM employees WHERE company_id=? AND employee_number=?',[a,'NEW100']);assert.equal(employeeRows.length,1);
  assert.equal((await q('SELECT id FROM employees WHERE company_id=? AND employee_number=?',[b,'NEW100'])).length,0);
  const importedUser=randomUUID(),importedHash='c'.repeat(64);
  await q('INSERT INTO users(id,company_id,username,display_name,password_hash,role) VALUES(?,?,?,?,?,?)',[importedUser,a,'imported-fixture','Imported Fixture','unused','employee']);
  await q('INSERT INTO employee_accounts(user_id,company_id,employee_id) VALUES(?,?,?)',[importedUser,a,employeeRows[0].id]);
  await q('INSERT INTO sessions(token_hash,user_id,company_id,expires_at,session_id,created_at,last_seen_at) VALUES(?,?,?,?,?,?,?)',[importedHash,importedUser,a,expires,randomUUID(),data.now,data.now]);
  remote.seedFile('/inbound','exit.csv','employee_number,work_email,full_name,exit_date\nNEW100,new.person@example.invalid,New Fixture Person,2021-01-01\n');remote.seedFile('/inbound','exit.csv.ready','ready');
  const exited=await runConnectionInboundSync(requestScopedDb(db,user),user,activeConnection,{mockStore:remote,auditFn:audit});assert.equal(exited.runs[0].updatedCount,1);
  const sessionAfter=await q('SELECT expires_at FROM sessions WHERE token_hash=?',[importedHash]);assert.equal(sessionAfter[0].expires_at,'1970-01-01T00:00:00.000Z');
  const raw=await new mssql.ConnectionPool(config).connect();
  try{
   assert.equal((await raw.request().query('SELECT id FROM dbo.integration_sync_runs')).recordset.length,5);
   const rejectWithoutContext=async(statement,values)=>{
    const transaction=new mssql.Transaction(raw);await transaction.begin();
    try{const request=new mssql.Request(transaction);for(const [key,value] of Object.entries(values))request.input(key,value);await assert.rejects(request.query(`${guard}\n${statement}`),/company transaction|role revocation/i)}finally{await transaction.rollback()}
   };
   await rejectWithoutContext('EXEC dbo.inattend_single_identity_tenant_lookup @company',{company:a});
   await rejectWithoutContext('EXEC dbo.inattend_single_identity_enroll_company @tenant,@source,@newcompany,@actor',{tenant:data.tenant,source:a,newcompany:unassigned,actor:user.id});
   await rejectWithoutContext('EXEC dbo.inattend_single_identity_revoke_role @hash,@actor,@company,@target,@role',{hash:sessionTokenHash,actor:user.id,company:a,target:user.id,role:'system_admin'});
  }finally{await raw.close()}
  assert.equal(pools.size,2);
  return {oneLoginForTwoCompanies:true,automaticCompanyInventory:true,applicationMembershipChecked:true,companyScopedQueryRead:true,companyMappingReads:true,connectionHistoryAndQuarantineReads:true,auditedMappingAndConnectionWrites:true,auditedCompanyAndOrganizationArchive:true,sealedExportGeneratedAndRecorded:true,sftpQuarantineAndDuplicateTested:true,validEmployeeImportedAndExitRevokedSession:true,quarantineRetryAndDismissal:true,revokedSessionAndStaleAndCrossCompanyWritesRejected:true,tenantMismatchRejected:true,companyPoolsSeparated:true,sharedLoginCanReadBothCompanies:true};
 }finally{for(const pool of pools.values())await pool.close();await admin.close()}
}});
await unlink(intentPath);console.log(JSON.stringify(result,null,2));
