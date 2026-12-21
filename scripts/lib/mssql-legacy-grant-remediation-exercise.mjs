import assert from 'node:assert/strict';
import {buildLegacyGrantRemediation,UNSAFE_V116_LEGACY_PROCS} from './mssql-legacy-grant-remediation.mjs';
import {runLocalP0Sqlcmd} from './mssql-p0-sqlcmd.mjs';

export async function exerciseLegacyGrantRemediation({fixture,q,execute,runtime}){
 const {names,server,marker,loginSids}=fixture.intent,{databaseId}=fixture.observed;
 const principals=[{name:names.runtime,sid:loginSids.runtime.slice(2)},{name:names.bootstrap,sid:loginSids.bootstrap.slice(2)}];
 const version=Number((await q('SELECT MAX(version) v FROM dbo.schema_migrations'))[0].v);
 const script=buildLegacyGrantRemediation({serverName:server,database:names.database,databaseId,schemaVersion:version,principals,auditPrincipal:names.bootstrap});
 const guard=`IF DB_ID(N'${names.database}')<>${databaseId} OR NOT EXISTS(SELECT 1 FROM [${names.database}].sys.extended_properties WHERE class=0 AND name=N'inattend_p0_marker' AND CONVERT(nvarchar(128),value)=N'${marker}') THROW 51000,'STOP_FIXTURE_IDENTITY',1;`;
 for(const p of principals)for(const proc of UNSAFE_V116_LEGACY_PROCS)await q(`GRANT EXECUTE ON dbo.[${proc}] TO [${p.name}]`);
 await q(`GRANT UPDATE ON dbo.audit_events TO [${names.bootstrap}]`);
 const count=async()=>Number((await q("SELECT COUNT(*) n FROM sys.database_permissions d JOIN sys.objects o ON o.object_id=d.major_id WHERE d.class=1 AND d.permission_name='EXECUTE' AND d.state='G' AND d.grantee_principal_id IN (DATABASE_PRINCIPAL_ID(?),DATABASE_PRINCIPAL_ID(?)) AND o.name IN ("+UNSAFE_V116_LEGACY_PROCS.map(()=>'?').join(',')+')',[names.runtime,names.bootstrap,...UNSAFE_V116_LEGACY_PROCS]))[0].n);
 assert.equal(await count(),48);
 // An inherited schema grant must prevent a falsely successful remediation.
 await q(`GRANT EXECUTE ON SCHEMA::dbo TO [${names.runtime}]`);
 try{await assert.rejects(runLocalP0Sqlcmd(`${guard}\n${script}`))}finally{await q(`REVOKE EXECUTE ON SCHEMA::dbo FROM [${names.runtime}]`)}
 assert.equal(await count(),48,'failed verification rolls back every revocation');
 await runLocalP0Sqlcmd(`${guard}\nBEGIN TRAN; ${script}\nROLLBACK;`);
 assert.equal(await count(),48,'outer rollback restores the original grants');
 await runLocalP0Sqlcmd(`${guard}\n${script}`);
 assert.equal(await count(),0);
 assert.equal((await execute(runtime,"SELECT HAS_PERMS_BY_NAME('dbo.inattend_delete_external_code_mapping','OBJECT','EXECUTE') allowed"))[0].allowed,0);
 const logs=await q("SELECT COUNT(*) n FROM audit_events WHERE action='security.legacy_cleanup_grants_revoked' AND target_id IN (?,?)",[names.runtime,names.bootstrap]);assert.equal(Number(logs[0].n),2);
 return {unsafeGrantsRevoked:48,inheritedGrantRejected:true,rollbackVerified:true,auditEventsInserted:2};
}
