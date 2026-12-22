import {randomUUID} from 'node:crypto';
import {writeSingleIdentityConnection} from './singleIdentityConnectionWrite.js';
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
  const rows=db.singleIdentityRouting?await q(`SELECT TOP (100) id,tenant_id,company_id,name,external_source,direction,transport,host,port,username,auth_method,
   CASE WHEN secret_ciphertext IS NOT NULL AND DATALENGTH(secret_ciphertext)>0 THEN 1 ELSE 0 END AS has_secret,
   known_host_fingerprint,inbound_path,outbound_path,archive_path,require_ready_marker,pgp_enabled,
   CASE WHEN pgp_public_key_armored IS NOT NULL AND DATALENGTH(pgp_public_key_armored)>0 THEN 1 ELSE 0 END AS has_pgp_public_key,
   pgp_private_key_ref,mapping_profile_id,schedule_cron,expected_interval_minutes,is_enabled,archived_at,last_checked_at,last_success_at,last_missing_alert_at,row_version,updated_at
   FROM integration_connections WHERE tenant_id=? AND (company_id IS NULL OR company_id=?) ORDER BY name,id`,[tenant,company]):await q('EXEC dbo.inattend_company_connection_list ?,?',[tenant,company]);
  if(!Array.isArray(rows)||rows.some(r=>!validRowScope(r,tenant,company)))throw new Error('Invalid scoped connection list result.');
  return rows;
 });
}

export async function getCompanyConnection({db,user,id}){
 requireMssqlConnVersion(db);
 const tenant=user?.tenant_id,company=user?.company_id;
 if(typeof tenant!=='string'||typeof company!=='string'||typeof id!=='string')throw fail('Verified tenant and company scope required.',409,'INTEGRATION_SCOPE_UNAVAILABLE');
 return db.scopedTransaction(user,async q=>{
  const rows=db.singleIdentityRouting?await q('SELECT * FROM integration_connections WHERE tenant_id=? AND (company_id IS NULL OR company_id=?) AND id=?',[tenant,company,id]):await q('EXEC dbo.inattend_company_connection_get ?,?,?',[tenant,company,id]);
  if(!Array.isArray(rows)||rows.length>1||(rows.length&&!validRowScope(rows[0],tenant,company)))throw new Error('Invalid scoped connection lookup result.');
  return rows[0]||null;
 });
}

export async function writeCompanyConnection({db,user,sessionTokenHash,id,expectedVersion=0,fields}){
 requireMssqlConnVersion(db);
 const tenant=user?.tenant_id,company=user?.company_id,actor=user?.id;
 if(typeof sessionTokenHash!=='string'||!sessionTokenHash||typeof tenant!=='string'||typeof company!=='string'||typeof actor!=='string')
  throw fail('Verified session and person identity required.',409,'INTEGRATION_SCOPE_UNAVAILABLE');
 if(db.singleIdentityRouting)return writeSingleIdentityConnection({db,user,sessionTokenHash,id,expectedVersion,fields});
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
