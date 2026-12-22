import {randomUUID} from 'node:crypto';
import {updateSingleIdentityDlq} from './singleIdentityDlq.js';
const fail=(message,status,code)=>Object.assign(new Error(message),{status,code});
const requireMssqlDlqOpsVersion=db=>{
 if(db.provider!=='mssql'||!Number.isSafeInteger(db.schemaVersion)||db.schemaVersion<134)
  throw fail('Scoped quarantine/export operations require a verified database upgrade.',409,'INTEGRATION_SCOPE_UNAVAILABLE');
};

export async function listOpenDlqCandidates({db,user,syncRunId='',errorCode=''}){
 requireMssqlDlqOpsVersion(db);
 const tenant=user?.tenant_id,company=user?.company_id;
 if(typeof tenant!=='string'||typeof company!=='string')throw fail('Verified tenant and company scope required.',409,'INTEGRATION_SCOPE_UNAVAILABLE');
 return db.scopedTransaction(user,async q=>{
  const rows=db.singleIdentityRouting?await q("SELECT TOP (500) id,company_id,sync_run_id,row_number,error_code,error_message,identifier,raw_row_json,resolved,resolution_status,retry_count,created_at FROM integration_dlq WHERE company_id=? AND resolved=0 AND (?='' OR sync_run_id=?) AND (?='' OR error_code=?) ORDER BY row_number,id",[company,syncRunId,syncRunId,errorCode,errorCode]):await q('EXEC dbo.inattend_company_dlq_candidates ?,?,?,?',[tenant,company,syncRunId||'',errorCode||'']);
  if(!Array.isArray(rows)||rows.length>500||rows.some(r=>typeof r.company_id!=='string'||r.company_id.toLowerCase()!==company.toLowerCase()))
   throw new Error('Invalid scoped DLQ candidates result.');
  return rows;
 });
}

export async function getCompanySyncRun(q,{tenant,company,runId,singleIdentityRouting=false}){
 const rows=singleIdentityRouting?await q('SELECT id,company_id,tenant_id,connection_id,dataset_type,import_mode,source_system,date_format,cutover_date,attendance_mode,status,dlq_count FROM integration_sync_runs WHERE id=? AND company_id=? AND tenant_id=?',[runId,company,tenant]):await q('EXEC dbo.inattend_company_dlq_sync_run_get ?,?,?',[tenant,company,runId]);
 if(!Array.isArray(rows)||rows.length>1||(rows.length&&String(rows[0].company_id||'').toLowerCase()!==company.toLowerCase()))
  throw new Error('Invalid scoped sync run lookup result.');
 return rows[0]||null;
}

export async function dismissCompanyDlqItem({db,user,sessionTokenHash,id,reason}){
 requireMssqlDlqOpsVersion(db);
 const tenant=user?.tenant_id,company=user?.company_id,actor=user?.id;
 if(typeof sessionTokenHash!=='string'||!sessionTokenHash||typeof tenant!=='string'||typeof company!=='string'||typeof actor!=='string')
  throw fail('Verified session and person identity required.',409,'INTEGRATION_SCOPE_UNAVAILABLE');
 const now=new Date().toISOString();
 return db.scopedTransaction(user,async q=>{
  if(db.singleIdentityRouting)return updateSingleIdentityDlq(q,{sessionTokenHash,company,actor,id,now,operation:'dismiss',reason});
  const res=await q('EXEC dbo.inattend_person_dlq_dismiss ?,?,?,?,?,?,?,?',[sessionTokenHash,tenant,company,actor,id,reason,now,randomUUID()]);
  if(!Array.isArray(res)||res.length!==1)throw new Error('Invalid DLQ dismiss result.');
  return {id:res[0].id,syncRunId:res[0].sync_run_id,openCount:Number(res[0].open_count||0)};
 });
}

export async function recordCompanyDlqRetryItem(q,{sessionTokenHash,tenant,company,actor,id,resolved,errorCode='',errorMessage='',now,singleIdentityRouting=false}){
 if(singleIdentityRouting)return updateSingleIdentityDlq(q,{sessionTokenHash,company,actor,id,now,operation:resolved?'resolved':'failed',errorCode,errorMessage});
 const res=await q('EXEC dbo.inattend_person_dlq_retry_update ?,?,?,?,?,?,?,?,?',[sessionTokenHash,tenant,company,actor,id,resolved?1:0,errorCode||null,errorMessage?String(errorMessage).slice(0,500):null,now]);
 if(!Array.isArray(res)||res.length!==1)throw new Error('Invalid DLQ retry update result.');
 return {id:res[0].id,syncRunId:res[0].sync_run_id,openCount:Number(res[0].open_count||0)};
}

export async function recordCompanySealedExport({db,user,sessionTokenHash,exportId,connectionId=null,pkg,deliveredTransport,deliveryStatus}){
 requireMssqlDlqOpsVersion(db);
 const tenant=user?.tenant_id,company=user?.company_id,actor=user?.id;
 if(typeof sessionTokenHash!=='string'||!sessionTokenHash||typeof tenant!=='string'||typeof company!=='string'||typeof actor!=='string')
  throw fail('Verified session and person identity required.',409,'INTEGRATION_SCOPE_UNAVAILABLE');
 const now=new Date().toISOString();
 return db.scopedTransaction(user,async q=>{
  if(db.singleIdentityRouting){
   const sessions=await q("SELECT s.user_id FROM sessions s WITH (UPDLOCK,HOLDLOCK) JOIN users u ON u.id=s.user_id AND u.company_id=s.company_id WHERE s.token_hash=? AND s.user_id=? AND s.expires_at>? AND COALESCE(u.status,'Active')='Active'",[sessionTokenHash,actor,now]);
   if(sessions.length!==1)throw fail('The authenticated session is no longer active.',401,'SESSION_EXPIRED');
   if(connectionId){const connections=await q('SELECT id FROM integration_connections WHERE id=? AND tenant_id=? AND (company_id=? OR company_id IS NULL)',[connectionId,tenant,company]);if(connections.length!==1)throw fail('Target integration connection not found.',404,'NOT_FOUND')}
   await q('INSERT INTO sealed_export_runs(id,tenant_id,company_id,connection_id,period_key,template_type,snapshot_version,previous_snapshot_version,is_retro_delta,row_count,unmapped_warning_count,checksum_sha256,delivered_transport,delivery_status,exported_by,exported_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',[exportId,tenant,company,connectionId||null,pkg.periodKey,pkg.templateType,Number(pkg.snapshotVersion),pkg.previousSnapshotVersion==null?null:Number(pkg.previousSnapshotVersion),pkg.isRetroDelta?1:0,Number(pkg.rowCount),Number(pkg.unmappedWarningCount),pkg.checksumSha256,deliveredTransport,deliveryStatus,actor,now]);
   await q('INSERT INTO audit_events(id,company_id,actor_id,action,target_id,occurred_at) VALUES(?,?,?,?,?,?)',[randomUUID(),company,actor,`integration.sealed_export_${deliveredTransport.toLowerCase()}`,`${exportId}:${pkg.periodKey}:${pkg.templateType}`.slice(0,64),now]);
   return {id:exportId};
  }
  const res=await q('EXEC dbo.inattend_person_sealed_export_record ?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?',[
   sessionTokenHash,tenant,company,actor,exportId,connectionId||null,pkg.periodKey,pkg.templateType,
   Number(pkg.snapshotVersion),pkg.previousSnapshotVersion==null?null:Number(pkg.previousSnapshotVersion),
   pkg.isRetroDelta?1:0,Number(pkg.rowCount),Number(pkg.unmappedWarningCount),pkg.checksumSha256,
   deliveredTransport,deliveryStatus,now,randomUUID(),
  ]);
  if(!Array.isArray(res)||res.length!==1)throw new Error('Invalid sealed export record result.');
  return {id:res[0].id};
 });
}
