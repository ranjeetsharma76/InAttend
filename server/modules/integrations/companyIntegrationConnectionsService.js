import {randomUUID} from 'node:crypto';
const fail=(message,status,code)=>Object.assign(new Error(message),{status,code});
const requireMssqlConnVersion=db=>{
 if(db.provider!=='mssql'||!Number.isSafeInteger(db.schemaVersion)||db.schemaVersion<133)
  throw fail('Scoped connection access requires a verified database upgrade.',409,'INTEGRATION_SCOPE_UNAVAILABLE');
};
const validRowScope=(row,tenant,company)=>row
 &&typeof row.tenant_id==='string'&&row.tenant_id.toLowerCase()===tenant.toLowerCase()
 &&(row.company_id===null||row.company_id===undefined||(typeof row.company_id==='string'&&row.company_id.toLowerCase()===company.toLowerCase()));

export async function listCompanyConnections({db,user}){
 requireMssqlConnVersion(db);
 const tenant=user?.tenant_id,company=user?.company_id;
 if(typeof tenant!=='string'||typeof company!=='string')throw fail('Verified tenant and company scope required.',409,'INTEGRATION_SCOPE_UNAVAILABLE');
 return db.scopedTransaction(user,async q=>{
  const rows=await q('EXEC dbo.inattend_company_connection_list ?,?',[tenant,company]);
  if(!Array.isArray(rows)||rows.some(r=>!validRowScope(r,tenant,company)))throw new Error('Invalid scoped connection list result.');
  return rows;
 });
}

export async function getCompanyConnection({db,user,id}){
 requireMssqlConnVersion(db);
 const tenant=user?.tenant_id,company=user?.company_id;
 if(typeof tenant!=='string'||typeof company!=='string'||typeof id!=='string')throw fail('Verified tenant and company scope required.',409,'INTEGRATION_SCOPE_UNAVAILABLE');
 return db.scopedTransaction(user,async q=>{
  const rows=await q('EXEC dbo.inattend_company_connection_get ?,?,?',[tenant,company,id]);
  if(!Array.isArray(rows)||rows.length>1||(rows.length&&!validRowScope(rows[0],tenant,company)))throw new Error('Invalid scoped connection lookup result.');
  return rows[0]||null;
 });
}

export async function writeCompanyConnection({db,user,sessionTokenHash,id,expectedVersion=0,fields}){
 requireMssqlConnVersion(db);
 const tenant=user?.tenant_id,company=user?.company_id,actor=user?.id;
 if(typeof sessionTokenHash!=='string'||!sessionTokenHash||typeof tenant!=='string'||typeof company!=='string'||typeof actor!=='string')
  throw fail('Verified session and person identity required.',409,'INTEGRATION_SCOPE_UNAVAILABLE');
 const now=new Date().toISOString();
 return db.scopedTransaction(user,async q=>{
  const res=await q(
   'EXEC dbo.inattend_person_connection_write ?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?',
   [
    sessionTokenHash,tenant,company,actor,id,Number(expectedVersion||0),
    fields.name,fields.externalSource,fields.direction,fields.transport,
    fields.host??null,Number(fields.port||22),fields.username??null,fields.authMethod,
    fields.secretCiphertext??null,fields.knownHostFingerprint??null,
    fields.inboundPath??null,fields.outboundPath??null,fields.archivePath??null,
    fields.requireReadyMarker?1:0,fields.pgpEnabled?1:0,
    fields.pgpPublicKeyArmored??null,fields.pgpPrivateKeyRef??null,
    fields.mappingProfileId??null,fields.scheduleCron??null,
    Number(fields.expectedIntervalMinutes||1440),fields.isEnabled?1:0,now,randomUUID(),
   ]
  );
  if(!Array.isArray(res)||res.length!==1)throw new Error('Invalid connection write result.');
  return {id:res[0].id,rowVersion:Number(res[0].row_version)};
 });
}
