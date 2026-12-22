const fail=(message,status,code)=>Object.assign(new Error(message),{status,code});

export async function readCompanyDlq({db,user,exportRows=false,status='OPEN',errorCode='',syncRunId=''}){
 if(db.provider!=='mssql'||!Number.isSafeInteger(db.schemaVersion)||db.schemaVersion<132||typeof user?.tenant_id!=='string'||typeof user?.company_id!=='string')throw fail('Scoped quarantine reads require a verified database upgrade.',409,'INTEGRATION_SCOPE_UNAVAILABLE');
 if(typeof errorCode!=='string'||errorCode.length>64||typeof syncRunId!=='string'||syncRunId.length>64)throw fail('Invalid quarantine filter.',400,'INVALID_FILTER');
 const normalized=['OPEN','RETRIED','DISMISSED'].includes(status)?status:'ALL';
 return db.scopedTransaction(user,async q=>{
  let rows;
  if(db.singleIdentityRouting){
   if(exportRows)rows=await q('SELECT TOP (500) company_id,sync_run_id,row_number,error_code,identifier,error_message,resolution_status,raw_row_json FROM integration_dlq WHERE company_id=? ORDER BY created_at DESC,row_number ASC,id ASC',[user.company_id]);
   else{
    const where=['d.company_id=?'],args=[user.company_id];
    if(normalized==='OPEN')where.push('d.resolved=0');
    if(normalized==='RETRIED'||normalized==='DISMISSED'){where.push('d.resolution_status=?');args.push(normalized)}
    if(errorCode){where.push('d.error_code=?');args.push(errorCode)}
    if(syncRunId){where.push('d.sync_run_id=?');args.push(syncRunId)}
    rows=await q(`SELECT TOP (250) d.company_id,d.id,d.sync_run_id,d.row_number,d.error_code,d.error_message,d.identifier,d.raw_row_json,d.resolved,d.resolution_status,d.resolution_reason,d.resolved_at,d.retry_count,d.created_at,r.source_system,r.dataset_type,r.source_filename FROM integration_dlq d JOIN integration_sync_runs r ON r.id=d.sync_run_id AND r.company_id=d.company_id WHERE ${where.join(' AND ')} ORDER BY d.created_at DESC,d.row_number ASC,d.id ASC`,args);
   }
  }else rows=exportRows?await q('EXEC dbo.inattend_company_dlq_export ?,?',[user.tenant_id,user.company_id]):await q('EXEC dbo.inattend_company_dlq_list ?,?,?,?,?',[user.tenant_id,user.company_id,normalized,errorCode,syncRunId]);
  if(!Array.isArray(rows)||rows.length>(exportRows?500:250)||rows.some(r=>typeof r.company_id!=='string'||r.company_id.toLowerCase()!==user.company_id.toLowerCase()))throw new Error('Invalid scoped quarantine result.');
  return rows.map(({company_id,...row})=>row);
 });
}
