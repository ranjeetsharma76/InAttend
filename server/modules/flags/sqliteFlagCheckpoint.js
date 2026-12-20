import {randomUUID} from 'node:crypto';
import {FLAG_FIELDS,inspectSqliteFlagCopy,normalizeFlag,assertSingleCompanyTenants} from './sqliteFlagBackfill.js';

const compare=(a,b)=>a<b?-1:a>b?1:0;
const stable=(rows,{snapshot=false}={})=>{
 if(!Array.isArray(rows))throw new Error('Invalid checkpoint flag rows.');
 const ids=new Set(),keys=new Set();
 return rows.map(row=>{
  const normalized=normalizeFlag(row,row?.tenant_id);
  if(snapshot&&(Object.keys(row).length!==FLAG_FIELDS.length||FLAG_FIELDS.some(key=>!Object.is(row[key],normalized[key]))))throw new Error('Checkpoint flag values are not canonical.');
  const key=JSON.stringify([normalized.tenant_id,normalized.company_id,normalized.module_key]);
  if(ids.has(normalized.id)||keys.has(key))throw new Error('Duplicate checkpoint flag identity.');
  ids.add(normalized.id);keys.add(key);return normalized;
 }).sort((a,b)=>compare(a.id,b.id));
};
const stableMembership=rows=>{
 if(!Array.isArray(rows))throw new Error('Invalid checkpoint membership.');
 const companies=new Set();
 return rows.map(row=>{
  if(!row||Object.keys(row).length!==2||typeof row.company_id!=='string'||!row.company_id.trim()||typeof row.tenant_id!=='string'||!row.tenant_id.trim()||companies.has(row.company_id))throw new Error('Invalid or duplicate checkpoint membership.');
  companies.add(row.company_id);return {company_id:row.company_id,tenant_id:row.tenant_id};
 }).sort((a,b)=>compare(a.company_id,b.company_id)||compare(a.tenant_id,b.tenant_id));
};
const matches=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const snapshotFormat='lossless-flag-strings-v1';
const encodeSnapshot=rows=>JSON.stringify({format:snapshotFormat,rows});
const decodeSnapshot=json=>{
 const snapshot=JSON.parse(json);
 if(!snapshot||snapshot.format!==snapshotFormat||!Array.isArray(snapshot.rows))
  throw new Error('Legacy or unknown checkpoint format cannot prove lossless values; automatic rollback is blocked.');
 return snapshot.rows;
};
const assertRestorableIds=rows=>{
 if(rows.some(row=>typeof row.id!=='string'||!row.id.length||row.id.length>64))
  throw new Error('Flag ID cannot be represented safely in the legacy schema; checkpoint is blocked.');
};
const credentials=(db,actor,reason)=>{
 if(db.provider!=='sqlite')throw new Error('Flag checkpoint and rollback are verified only for SQLite.');
 if(!String(actor||'').trim()||String(actor).length>64||!String(reason||'').trim()||String(reason).length>500)throw new Error('A preview actor and reason are required.');
};

// A checkpoint does not switch the application to v2. It records both copies
// under one write lock; the later rollback refuses independently changed v1 data.
export async function createSqliteFlagCheckpoint(db,{actorId,reason}={}){
 credentials(db,actorId,reason);
 return db.transaction(q=>createFlagCheckpoint(q,{actorId,reason}));
}

export async function createFlagCheckpoint(q,{actorId,reason}){
  const data=await inspectSqliteFlagCopy(q);
  if(data.missing.length)throw new Error('Complete the staged backfill before creating a checkpoint.');
  assertRestorableIds([...data.legacy,...data.staged]);
  const id=randomUUID(),now=new Date().toISOString();
  await q('INSERT INTO module_flag_cutover_checkpoints(id,actor_id,reason,legacy_json,staged_json,membership_json,created_at) VALUES(?,?,?,?,?,?,?)',
   [id,String(actorId),String(reason),encodeSnapshot(stable(data.legacy)),encodeSnapshot(stable(data.staged)),JSON.stringify(stableMembership(data.memberships)),now]);
  return {checkpointId:id,flags:data.legacy.length,companies:data.memberships.length};
}

export async function rollbackSqliteFlags(db,{checkpointId,actorId,reason}={}){
 credentials(db,actorId,reason);
 if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(checkpointId||'')))throw new Error('A valid checkpoint ID is required.');
 return db.transaction(q=>rollbackFlagCheckpoint(q,{checkpointId,actorId,reason}));
}

export async function rollbackFlagCheckpoint(q,{checkpointId,actorId,reason,requireCutover=false,operatorRole='preview_operator'}){
  const checkpoints=await q('SELECT legacy_json,staged_json,membership_json FROM module_flag_cutover_checkpoints WHERE id=?',[checkpointId]);
  if(checkpoints.length!==1)throw new Error('Flag checkpoint not found.');
  if(requireCutover&&!(await q("SELECT id FROM module_flag_cutover_events WHERE checkpoint_id=? AND event_type='CUTOVER'",[checkpointId])).length)throw new Error('A recorded cutover event is required before network rollback.');
  if((await q("SELECT id FROM module_flag_cutover_events WHERE checkpoint_id=? AND event_type='ROLLBACK'",[checkpointId])).length)throw new Error('This checkpoint has already been rolled back.');
  const checkpoint=checkpoints[0],priorLegacy=stable(decodeSnapshot(checkpoint.legacy_json),{snapshot:true}),priorStaged=stable(decodeSnapshot(checkpoint.staged_json),{snapshot:true}),priorMembership=stableMembership(JSON.parse(checkpoint.membership_json));
  const legacy=stable(await q(`SELECT ${FLAG_FIELDS.join(',')} FROM tenant_module_flags ORDER BY id`));
  const staged=stable(await q(`SELECT ${FLAG_FIELDS.join(',')} FROM tenant_module_flags_v2 ORDER BY id`));
  const memberships=await q("SELECT m.company_id,m.tenant_id FROM inattend_company_tenants m JOIN inattend_tenants t ON t.id=m.tenant_id WHERE t.status='Active' ORDER BY m.company_id");
  const companies=await q('SELECT id FROM companies');
  if(!matches(legacy,priorLegacy))throw new Error('Legacy flags changed since the checkpoint; rollback is blocked.');
  if(!matches(stableMembership(memberships),priorMembership))throw new Error('Company or tenant membership changed since the checkpoint.');
  assertSingleCompanyTenants(memberships,companies);
  const owners=new Map(memberships.map(m=>[m.tenant_id,m.company_id]));
  const history=await q('SELECT tenant_id FROM module_flag_audit');
  if(history.some(h=>owners.has(h.tenant_id)&&owners.get(h.tenant_id)!==h.tenant_id))throw new Error('Tenant audit history requires reconciliation before rollback.');
  const priorById=new Map(priorStaged.map(row=>[row.id,row])),currentById=new Map(staged.map(row=>[row.id,row]));
  for(const prior of priorStaged)if(!currentById.has(prior.id))throw new Error('Staged flag deletion cannot be rolled back automatically.');
  const oldById=new Map(legacy.map(row=>[row.id,row])),changes=[];
  for(const row of staged){
   const owner=owners.get(row.tenant_id),prior=priorById.get(row.id),old=oldById.get(row.id);
   if(!owner||row.id.length>64||(row.company_id&&row.company_id!==owner))throw new Error('Staged flag cannot be represented safely in the legacy schema.');
   if(![0,1].includes(row.is_entitled)||![0,1].includes(row.is_enabled)||!Number.isSafeInteger(row.row_version)||row.row_version<1)throw new Error('Staged flag has invalid state or version.');
   if(prior&&(['tenant_id','company_id','module_key'].some(k=>prior[k]!==row[k])))throw new Error('Staged flag identity changed since the checkpoint.');
   if(!prior&&old)throw new Error('A staged flag ID conflicts with a legacy flag.');
   const desired=normalizeFlag(row,owner);
   if(!old||!matches(old,desired)){
    if(prior&&row.row_version<=prior.row_version)throw new Error('Staged flag changes require a newer row version.');
    changes.push({old,desired,owner});
   }
  }
  const now=new Date().toISOString();
  for(const {old,desired,owner} of changes){
   if(old){const fields=FLAG_FIELDS.filter(k=>k!=='id');await q(`UPDATE tenant_module_flags SET ${fields.map(k=>`${k}=?`).join(',')} WHERE id=?`,[...fields.map(k=>desired[k]),desired.id]);}
   else await q(`INSERT INTO tenant_module_flags(${FLAG_FIELDS.join(',')}) VALUES(${FLAG_FIELDS.map(()=>'?').join(',')})`,FLAG_FIELDS.map(k=>desired[k]));
   await q('INSERT INTO module_flag_audit(id,tenant_id,company_id,actor_person_id,actor_name,actor_role,before_json,after_json,reason,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)',
    [randomUUID(),owner,desired.company_id,String(actorId),String(actorId),operatorRole,JSON.stringify(old||{}),JSON.stringify(desired),String(reason),now]);
  }
  await q('INSERT INTO module_flag_cutover_events(id,checkpoint_id,event_type,actor_id,reason,details_json,created_at) VALUES(?,?,?,?,?,?,?)',
   [randomUUID(),checkpointId,'ROLLBACK',String(actorId),String(reason),JSON.stringify({flagsRestored:changes.length}),now]);
  return {checkpointId,flagsRestored:changes.length};
}
