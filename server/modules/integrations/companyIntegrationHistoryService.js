const unavailable=()=>Object.assign(new Error('Scoped integration history requires a verified database upgrade.'),{status:409,code:'INTEGRATION_SCOPE_UNAVAILABLE'});

export async function loadCompanyIntegrationHistory({db,user}){
 if(db.provider!=='mssql'||!Number.isSafeInteger(db.schemaVersion)||db.schemaVersion<131||typeof user?.tenant_id!=='string'||typeof user?.company_id!=='string')throw unavailable();
 return db.scopedTransaction(user,async q=>{
  const args=[user.tenant_id,user.company_id];
  const inbound=await q('EXEC dbo.inattend_company_sync_history ?,?',args);
  const outbound=await q('EXEC dbo.inattend_company_export_history ?,?',args);
  for(const rows of [inbound,outbound]){
   if(!Array.isArray(rows)||rows.length>100||rows.some(r=>typeof r.id!=='string'||typeof r.company_id!=='string'||r.company_id.toLowerCase()!==user.company_id.toLowerCase()))throw new Error('Invalid scoped integration history result.');
  }
  return {inbound:inbound.map(({company_id,...row})=>row),outbound:outbound.map(({company_id,...row})=>row)};
 });
}
