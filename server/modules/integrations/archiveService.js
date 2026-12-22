import {z} from 'zod';
import {randomUUID} from 'node:crypto';
import {requireCompanyOwnedIntegration} from './archiveBoundary.js';
import {changeSingleIdentityArchive} from './singleIdentityArchive.js';

const request=z.object({rowVersion:z.number().int().min(1),reason:z.string().trim().min(1).max(400)}).strict();
const kinds={mapping:{table:'external_code_mappings',flag:'is_active'},connection:{table:'integration_connections',flag:'is_enabled'}};
const fail=(message,status,code)=>Object.assign(new Error(message),{status,code});

// SQLite serializes this read and update with BEGIN IMMEDIATE. Other providers
// remain closed until their locking and tenant identities are exercised live.
export async function changeIntegrationArchive({db,user,sessionTokenHash,id,kind,restore,body,audit}){
 if(db.provider==='mssql'&&db.singleIdentityRouting){
  if(!kinds[kind]||typeof restore!=='boolean')throw new Error('Invalid archive operation.');
  const {rowVersion,reason}=request.parse(body);
  return changeSingleIdentityArchive({db,user,sessionTokenHash,id,kind,restore,rowVersion,reason,audit});
 }
 // The standard database assembly does not install this staged adapter. It may
 // only be supplied by trusted server configuration after deployment review.
 if(db.provider==='mssql'&&typeof db.orgArchiveIdentity==='function'){
  if(!kinds[kind]||typeof restore!=='boolean')throw new Error('Invalid archive operation.');
  const {rowVersion,reason}=request.parse(body);
  return db.orgArchiveIdentity({user,sessionTokenHash,id,kind,restore,rowVersion,reason});
 }
 if(db.provider!=='sqlite')throw fail('Archive and restore require verified database support.',409,'INTEGRATION_ARCHIVE_UNVERIFIED');
 const spec=kinds[kind];if(!spec||typeof restore!=='boolean')throw new Error('Invalid archive operation.');
 const {rowVersion,reason}=request.parse(body);
 const tenant=user.tenant_id||user.home_company_id||user.company_id,now=new Date().toISOString();
 return db.scopedTransaction(user,async q=>{
  const rows=await q(`SELECT id,company_id,row_version,archived_at,archive_previous_active,${spec.flag} FROM ${spec.table} WHERE id=? AND tenant_id=? AND (company_id IS NULL OR company_id=?)`,[id,tenant,user.company_id]);
  if(!rows.length)throw fail('Integration record not found.',404,'NOT_FOUND');
  const row=rows[0];requireCompanyOwnedIntegration(row.company_id);
  if(Number(row.row_version)!==rowVersion)throw fail('Record changed; refresh and retry.',409,'VERSION_CONFLICT');
  if(restore?!row.archived_at:!!row.archived_at)throw fail(restore?'Record is not archived.':'Record is already archived.',409,'ARCHIVE_STATE_CONFLICT');
  if(restore&&(row.archive_previous_active===null||row.archive_previous_active===undefined||![0,1].includes(Number(row.archive_previous_active))))throw fail('Previous state is unavailable.',409,'ARCHIVE_STATE_INVALID');
  const value=restore?Number(row.archive_previous_active):0;
  const changed=await q(`UPDATE ${spec.table} SET ${spec.flag}=?, archived_at=?, archive_previous_active=?,row_version=row_version+1,updated_by=?,updated_at=? WHERE id=? AND tenant_id=? AND company_id=? AND row_version=?`,[value,restore?null:now,restore?null:Number(row[spec.flag]),user.id,now,id,tenant,user.company_id,rowVersion]);
  if(Number(changed?.changes)!==1)throw fail('Record changed; refresh and retry.',409,'VERSION_CONFLICT');
  await q('INSERT INTO integration_archive_events(id,tenant_id,company_id,record_id,record_kind,action,reason,actor_id,occurred_at) VALUES(?,?,?,?,?,?,?,?,?)',[randomUUID(),tenant,user.company_id,id,kind,restore?'restored':'archived',reason,user.id,now]);
  await audit(q,user,`integration.${kind}_${restore?'restored':'archived'}`,id);
  return {id,rowVersion:rowVersion+1,archivedAt:restore?null:now};
 });
}
