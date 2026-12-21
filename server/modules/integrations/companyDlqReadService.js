const fail=(message,status,code)=>Object.assign(new Error(message),{status,code});

export async function readCompanyDlq({db,user,exportRows=false,status='OPEN',errorCode='',syncRunId=''}){
 if(db.provider!=='mssql'||!Number.isSafeInteger(db.schemaVersion)||db.schemaVersion<132||typeof user?.tenant_id!=='string'||typeof user?.company_id!=='string')throw fail('Scoped quarantine reads require a verified database upgrade.',409,'INTEGRATION_SCOPE_UNAVAILABLE');
 if(typeof errorCode!=='string'||errorCode.length>64||typeof syncRunId!=='string'||syncRunId.length>64)throw fail('Invalid quarantine filter.',400,'INVALID_FILTER');
 const normalized=['OPEN','RETRIED','DISMISSED'].includes(status)?status:'ALL';
 return db.scopedTransaction(user,async q=>{
  const rows=exportRows?await q('EXEC dbo.inattend_company_dlq_export ?,?',[user.tenant_id,user.company_id]):await q('EXEC dbo.inattend_company_dlq_list ?,?,?,?,?',[user.tenant_id,user.company_id,normalized,errorCode,syncRunId]);
  if(!Array.isArray(rows)||rows.length>(exportRows?500:250)||rows.some(r=>typeof r.company_id!=='string'||r.company_id.toLowerCase()!==user.company_id.toLowerCase()))throw new Error('Invalid scoped quarantine result.');
  return rows.map(({company_id,...row})=>row);
 });
}
