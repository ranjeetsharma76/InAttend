const unavailable=()=>Object.assign(new Error('Scoped integration history requires a verified database upgrade.'),{status:409,code:'INTEGRATION_SCOPE_UNAVAILABLE'});

export async function loadCompanyIntegrationHistory({db,user}){
 if(db.provider!=='mssql'||!Number.isSafeInteger(db.schemaVersion)||db.schemaVersion<131||typeof user?.tenant_id!=='string'||typeof user?.company_id!=='string')throw unavailable();
 return db.scopedTransaction(user,async q=>{
  const args=[user.tenant_id,user.company_id];
  const inbound=db.singleIdentityRouting?await q('SELECT TOP (100) company_id,id,connection_id,transport,remote_filename,pgp_encrypted,file_size_bytes,dataset_type,import_mode,source_system,source_filename,source_checksum_sha256,status,total_rows,created_count,updated_count,skipped_count,dlq_count,error_summary,audit_note,missing_file_alert_sent_at,started_at,finished_at,created_at FROM integration_sync_runs WHERE tenant_id=? AND company_id=? ORDER BY created_at DESC,id ASC',args):await q('EXEC dbo.inattend_company_sync_history ?,?',args);
  const outbound=db.singleIdentityRouting?await q('SELECT TOP (100) company_id,id,connection_id,period_key,template_type,snapshot_version,previous_snapshot_version,is_retro_delta,row_count,unmapped_warning_count,checksum_sha256,delivered_transport,delivery_status,exported_by,exported_at FROM sealed_export_runs WHERE tenant_id=? AND company_id=? ORDER BY exported_at DESC,id ASC',args):await q('EXEC dbo.inattend_company_export_history ?,?',args);
  for(const rows of [inbound,outbound]){
   if(!Array.isArray(rows)||rows.length>100||rows.some(r=>typeof r.id!=='string'||typeof r.company_id!=='string'||r.company_id.toLowerCase()!==user.company_id.toLowerCase()))throw new Error('Invalid scoped integration history result.');
  }
  return {inbound:inbound.map(({company_id,...row})=>row),outbound:outbound.map(({company_id,...row})=>row)};
 });
}
