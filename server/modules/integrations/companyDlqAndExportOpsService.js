import {randomUUID} from 'node:crypto';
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
  const rows=await q('EXEC dbo.inattend_company_dlq_candidates ?,?,?,?',[tenant,company,syncRunId||'',errorCode||'']);
  if(!Array.isArray(rows)||rows.length>500||rows.some(r=>typeof r.company_id!=='string'||r.company_id.toLowerCase()!==company.toLowerCase()))
   throw new Error('Invalid scoped DLQ candidates result.');
  return rows;
 });
}

export async function getCompanySyncRun(q,{tenant,company,runId}){
 const rows=await q('EXEC dbo.inattend_company_dlq_sync_run_get ?,?,?',[tenant,company,runId]);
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
  const res=await q('EXEC dbo.inattend_person_dlq_dismiss ?,?,?,?,?,?,?,?',[sessionTokenHash,tenant,company,actor,id,reason,now,randomUUID()]);
  if(!Array.isArray(res)||res.length!==1)throw new Error('Invalid DLQ dismiss result.');
  return {id:res[0].id,syncRunId:res[0].sync_run_id,openCount:Number(res[0].open_count||0)};
 });
}

export async function recordCompanyDlqRetryItem(q,{sessionTokenHash,tenant,company,actor,id,resolved,errorCode='',errorMessage='',now}){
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
