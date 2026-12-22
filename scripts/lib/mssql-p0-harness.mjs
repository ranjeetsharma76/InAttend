// Read-only preflight primitives for the P0 harness. This module deliberately
// does not provision, grant, drop, or claim cleanup of SQL Server resources.
// Callers must obtain these facts from one guarded control connection immediately
// before a separately reviewed creation batch; a previous sample is not proof.
// These checks alone do not authorize provisioning or verify cleanup. Callers
// must verify server/database IDs, marker, paths, principal SIDs and teardown.
import {randomBytes} from 'node:crypto';
import {win32} from 'node:path';

export function newFixtureNames(){
 const suffix=`${new Date().toISOString().replace(/\D/g,'').slice(0,14)}_${randomBytes(4).toString('hex')}`;
 return Object.freeze({database:`inattend_p0_${suffix}`,migration:`inattend_p0_mig_${suffix}`,bootstrap:`inattend_p0_boot_${suffix}`,runtime:`inattend_p0_run_${suffix}`});
}

export function assertFixtureNames(names){
 if(!names||typeof names!=='object')throw new Error('Fixture names are required.');
 const fields=[['database','inattend_p0_'],['migration','inattend_p0_mig_'],['bootstrap','inattend_p0_boot_'],['runtime','inattend_p0_run_']];
 let suffix;
 for(const [key,prefix] of fields){
  const value=names[key];
  if(typeof value!=='string'||!value.startsWith(prefix)||!/^\d{14}_[a-f0-9]{8}$/.test(value.slice(prefix.length)))throw new Error(`Invalid fixture ${key} name.`);
  if(suffix===undefined)suffix=value.slice(prefix.length);
  else if(value.slice(prefix.length)!==suffix)throw new Error('Fixture names must share one unique suffix.');
 }
 if(new Set(fields.map(([key])=>names[key])).size!==fields.length)throw new Error('Fixture names must be distinct.');
 return true;
}

function exact(value,expected,label){if(value!==expected)throw new Error(`Preflight failed: ${label}.`)}
function count(value,label){if(!Number.isSafeInteger(value)||value<0)throw new Error(`Preflight failed: invalid ${label}.`);return value}

// A negative object ID denotes a SQL Server system object; this classification
// does not establish whether its grants match a clean installation.
export function countUnresolvedModelPermissions(rows,{metadataVisible,expectedCount}={}){
 if(metadataVisible!==true||!Array.isArray(rows)||!Number.isSafeInteger(expectedCount)||expectedCount<0||rows.length!==expectedCount)throw new Error('Model permission metadata is incomplete.');
 const seen=new Set();
 for(const row of rows){
  if(!row||!Number.isSafeInteger(row.majorId)||seen.has(row.majorId))throw new Error('Model permission targets are invalid or duplicated.');
  seen.add(row.majorId);
 }
 return rows.filter(row=>!row||row.class!==1||!Number.isSafeInteger(row.majorId)||row.majorId>=0||row.minorId!==0||typeof row.objectName!=='string'||!row.objectName.trim()||row.granteePrincipalId!==0||row.permissionName!=='SELECT'||row.state!=='G').length;
}

// Use counts from the same control connection used for any later creation.
// A quiet earlier sample is not permission to create a fixture later.
export function workloadStopReasons({otherUserSessions,otherActiveUserRequests,backupRestoreRequests,otherNonMasterSessions},{allowIdleMasterSessions=false}={}){
 const sessions=count(otherUserSessions,'other user sessions');
 const requests=count(otherActiveUserRequests,'other active user requests');
 const backups=count(backupRestoreRequests,'backup or restore requests');
 const nonMaster=allowIdleMasterSessions?count(otherNonMasterSessions,'other non-master sessions'):0;
 if(nonMaster>sessions)throw new Error('Invalid session counts.');
 return [(allowIdleMasterSessions?(nonMaster>0||sessions>10):sessions>1)?'other_user_sessions':null,requests>0?'other_active_user_requests':null,backups>0?'backup_or_restore':null].filter(Boolean);
}

// knownExists calibrates the service account in the same directory. An absent
// response without a visible parent is ambiguous and must never authorize a drop.
// The caller must establish that the known and candidate files share the same
// exact directory; booleans alone cannot attest path ownership or ACL access.
export function assertFileProbe({knownExists,absentExists,parentExists,knownPath,candidatePath,parentPath}){
 exact(knownExists,true,'known file visibility');
 exact(absentExists,false,'candidate file collision');
 exact(parentExists,true,'directory visibility');
 const absolute=value=>typeof value==='string'&&/^[A-Za-z]:\\/.test(value)&&!value.includes('\0')&&!value.split(/[\\/]+/).includes('..');
 if(![knownPath,candidatePath,parentPath].every(absolute))throw new Error('File probe requires absolute local paths without traversal.');
 const canonical=value=>win32.normalize(value).replace(/[\\]+$/,'').toLowerCase();
 const parent=canonical(parentPath),known=canonical(knownPath),candidate=canonical(candidatePath);
 if(canonical(win32.dirname(knownPath))!==parent||canonical(win32.dirname(candidatePath))!==parent||known===candidate)throw new Error('File probe paths must be distinct files in the verified directory.');
 return true;
}

export function assertP0Preflight(facts,{expectedServer,minFreeBytes,allowIdleMasterSessions=false}){
 if(!facts||typeof facts!=='object'||typeof expectedServer!=='string'||!expectedServer.trim())throw new Error('Preflight facts and expected server are required.');
 exact(facts.server,expectedServer,'server identity');
 exact(facts.service,'MSSQLSERVER','default instance');
 exact(facts.database,'master','control database');
 exact(facts.majorVersion,16,'SQL Server 2022');
 exact(facts.metadataVisible,true,'metadata visibility');
 exact(facts.canCreateDatabase,true,'database creation permission');
 exact(facts.canManageLogins,true,'login management permission');
 exact(facts.sqlAuthenticationEnabled,true,'SQL login availability');
 // Model is copied into every new database. Unknown permission targets cannot
 // be treated as harmless defaults without independently resolving them.
 for(const key of ['customModelObjects','customModelPrincipals','customModelSchemas','unresolvedModelPermissions','databaseNameCollisions','loginNameCollisions'])exact(count(facts[key],key),0,key);
 const workload=workloadStopReasons(facts,{allowIdleMasterSessions});
 if(workload.length)throw new Error(`Preflight failed: ${workload.join(', ')}.`);
 if(!Number.isSafeInteger(minFreeBytes)||minFreeBytes<=0||count(facts.freeBytes,'free bytes')<minFreeBytes)throw new Error('Preflight failed: insufficient verified capacity.');
 assertFileProbe(facts.dataFileProbe||{});assertFileProbe(facts.logFileProbe||{});
 return true;
}

// A name alone is not ownership: database IDs can be reused and a fixture can
// be replaced between checks. Preserve all of these values from creation.
export function assertFixtureIdentity(expected,observed){
 if(!expected||!observed)throw new Error('Fixture identity is required.');
 assertFixtureNames(expected.names);
 if(typeof expected.server!=='string'||!expected.server||!Number.isSafeInteger(expected.databaseId)||expected.databaseId<=4||
    typeof expected.createdAt!=='string'||!expected.createdAt||typeof expected.marker!=='string'||!/^[a-f0-9]{48}$/.test(expected.marker))throw new Error('Invalid expected fixture identity.');
 exact(observed.server,expected.server,'server identity');
 exact(observed.database,expected.names.database,'fixture database name');
 exact(observed.databaseId,expected.databaseId,'fixture database ID');
 exact(observed.createdAt,expected.createdAt,'fixture creation time');
 exact(observed.marker,expected.marker,'fixture marker');
 exact(observed.metadataVisible,true,'fixture metadata visibility');
 if(!Array.isArray(expected.files)||expected.files.length!==2||!Array.isArray(observed.files)||observed.files.length!==2||
    expected.files.some((file,index)=>typeof file!=='string'||!file||observed.files[index]!==file)||expected.files[0]===expected.files[1])throw new Error('Fixture file identity mismatch.');
 for(const key of ['migration','bootstrap','runtime']){
  const sid=expected.loginSids?.[key];
  if(typeof sid!=='string'||!/^0x[0-9a-f]+$/i.test(sid)||observed.loginSids?.[key]!==sid)throw new Error(`Fixture ${key} login identity mismatch.`);
 }
 if(new Set(['migration','bootstrap','runtime'].map(key=>expected.loginSids[key].toLowerCase())).size!==3)throw new Error('Fixture login identities must be distinct.');
 return true;
}

// Counts alone cannot prove ownership or file deletion. These checks apply only
// to the exact fixture names and paths previously verified by the caller.
export function assertFixtureTeardown(expected,report){
 if(!expected||!report||typeof report!=='object')throw new Error('Expected fixture and teardown report are required.');
 assertFixtureNames(expected.names);
 exact(report.server,expected.server,'teardown server identity');
 exact(report.database,expected.names.database,'teardown database identity');
 // Require the complete identity observed immediately before deletion.
 assertFixtureIdentity(expected,report.ownershipEvidence);
 if(!Array.isArray(expected.files)||expected.files.length!==2||!Array.isArray(report.files)||report.files.length!==2||expected.files.some((path,index)=>typeof path!=='string'||!path||report.files[index]!==path))throw new Error('Teardown file identity mismatch.');
 for(const [i,probe] of [report.dataFileProbe,report.logFileProbe].entries())if(probe?.candidatePath!==expected.files[i])throw new Error('Teardown probe does not target the verified fixture file.');
 for(const key of ['migration','bootstrap','runtime'])exact(report.names?.[key],expected.names[key],`teardown ${key} login name`);
 exact(report.metadataVisible,true,'teardown metadata visibility');
 for(const key of ['databases','logins','users','registeredFiles'])exact(count(report[key],key),0,key);
 assertFileProbe(report.dataFileProbe||{});
 assertFileProbe(report.logFileProbe||{});
 return '0 leftovers';
}
