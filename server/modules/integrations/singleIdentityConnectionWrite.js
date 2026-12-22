import {randomUUID} from 'node:crypto';
const fail=(message,status,code)=>Object.assign(new Error(message),{status,code});

export async function writeSingleIdentityConnection({db,user,sessionTokenHash,id,expectedVersion,fields}){
 const now=new Date().toISOString(),tenant=user.tenant_id,company=user.company_id,actor=user.id;
 const values=[fields.name,fields.externalSource,fields.direction,fields.transport,fields.host??null,Number(fields.port||22),fields.username??null,fields.authMethod,fields.secretCiphertext??null,fields.knownHostFingerprint??null,fields.inboundPath??null,fields.outboundPath??null,fields.archivePath??null,fields.requireReadyMarker?1:0,fields.pgpEnabled?1:0,fields.pgpPublicKeyArmored??null,fields.pgpPrivateKeyRef??null,fields.mappingProfileId??null,fields.scheduleCron??null,Number(fields.expectedIntervalMinutes||1440),fields.isEnabled?1:0];
 return db.scopedTransaction(user,async q=>{
  const sessions=await q("SELECT s.user_id FROM sessions s WITH (UPDLOCK,HOLDLOCK) JOIN users u ON u.id=s.user_id AND u.company_id=s.company_id WHERE s.token_hash=? AND s.user_id=? AND s.expires_at>? AND COALESCE(u.status,'Active')='Active'",[sessionTokenHash,actor,now]);
  if(sessions.length!==1)throw fail('The authenticated session is no longer active.',401,'SESSION_EXPIRED');
  if(expectedVersion){
   const rows=await q('SELECT id,archived_at,row_version FROM integration_connections WITH (UPDLOCK,HOLDLOCK) WHERE id=? AND tenant_id=? AND company_id=?',[id,tenant,company]);
   if(rows.length!==1)throw fail('Connection not found.',404,'NOT_FOUND');
   if(rows[0].archived_at)throw fail('Restore the connection before editing.',409,'INTEGRATION_ARCHIVED');
   if(Number(rows[0].row_version)!==expectedVersion)throw fail('Connection was modified elsewhere. Refresh and retry.',409,'VERSION_CONFLICT');
   const updated=await q(`UPDATE integration_connections SET name=?,external_source=?,direction=?,transport=?,host=?,port=?,username=?,auth_method=?,secret_ciphertext=COALESCE(?,secret_ciphertext),known_host_fingerprint=?,inbound_path=?,outbound_path=?,archive_path=?,require_ready_marker=?,pgp_enabled=?,pgp_public_key_armored=COALESCE(?,pgp_public_key_armored),pgp_private_key_ref=?,mapping_profile_id=?,schedule_cron=?,expected_interval_minutes=?,is_enabled=?,row_version=row_version+1,updated_by=?,updated_at=? OUTPUT INSERTED.id WHERE id=? AND tenant_id=? AND company_id=? AND row_version=?`,[...values,actor,now,id,tenant,company,expectedVersion]);
   if(updated.length!==1)throw fail('Connection was modified elsewhere. Refresh and retry.',409,'VERSION_CONFLICT');
  }else{
   await q(`INSERT INTO integration_connections(id,tenant_id,company_id,name,external_source,direction,transport,host,port,username,auth_method,secret_ciphertext,known_host_fingerprint,inbound_path,outbound_path,archive_path,require_ready_marker,pgp_enabled,pgp_public_key_armored,pgp_private_key_ref,mapping_profile_id,schedule_cron,expected_interval_minutes,is_enabled,row_version,created_at,updated_by,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,1,?,?,?)`,[id,tenant,company,...values,now,actor,now]);
  }
  await q('INSERT INTO audit_events(id,company_id,actor_id,action,target_id,occurred_at) VALUES(?,?,?,?,?,?)',[randomUUID(),company,actor,`integration.connection_${expectedVersion?'updated':'created'}`,id,now]);
  return {id,rowVersion:expectedVersion+1};
 });
}
