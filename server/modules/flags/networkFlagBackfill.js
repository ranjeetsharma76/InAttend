import {copyFlagPlan} from './sqliteFlagBackfill.js';
import {prepareMssqlFlagReads} from './mssqlFlagReads.js';
import {wrapMssqlFlagRw} from './mssqlFlagRwAdapter.js';

export async function lockNetworkFlagTables(q,provider,{checkpoints=false}={}){
 const tables=['companies','inattend_company_tenants','inattend_tenants','module_flag_audit',
  ...(checkpoints?['module_flag_cutover_checkpoints','module_flag_cutover_events']:[]),
  'tenant_module_flags','tenant_module_flags_v2'];
 if(provider==='postgres')await q(`LOCK TABLE ${tables.map(t=>`public.${t}`).join(', ')} IN SHARE ROW EXCLUSIVE MODE`);
 else if(provider==='mssql'){
  const rows=await q('EXEC dbo.inattend_lock_flag_tables ?',[checkpoints?1:0]);
  const locked=rows?.length===1?Number(rows[0].locked_tables):NaN;
  if(!Number.isSafeInteger(locked)||locked!==tables.length)throw new Error(`Module-flags lock procedure returned unexpected table count (expected ${tables.length}).`);
 }
 else throw new Error('Network flag locks require PostgreSQL or SQL Server.');
}

// Executed only with a migration identity during a quiesced maintenance window.
// The legacy table remains authoritative after this transaction commits.
 export async function backfillNetworkModuleFlags(db,{apply=false,actorId,reason,maintenanceConfirmed=false}={}){
  if(!['postgres','mssql'].includes(db.provider))throw new Error('Network flag backfill requires PostgreSQL or SQL Server.');
  if(!maintenanceConfirmed)throw new Error('A quiesced maintenance window is required for network backfill planning and writes.');
  if(apply&&db.provider==='postgres')throw new Error('PostgreSQL writes remain disabled until live backfill verification.');
  if(apply&&db.provider==='mssql'){
   if(!String(reason||'').trim()||String(reason).length>64)throw new Error('An actor and a reason of at most 64 characters are required.');
   return db.transaction(async q=>{
    const rows=await q('EXEC dbo.inattend_fm_v2_backfill_copy ?',[String(reason)]);
    const r=rows?.[0];
    if(!r)throw new Error('Backfill procedure returned no result.');
    return {sourceRows:Number(r.source_rows),alreadyCopied:Number(r.already_copied),toCopy:Number(r.applied),applied:Number(r.applied)};
   });
  }
  return db.transaction(async q=>{
   await lockNetworkFlagTables(q,db.provider);
   const readQ=db.provider==='mssql'?wrapMssqlFlagRw(await prepareMssqlFlagReads(q)):q;
   return copyFlagPlan(readQ,{apply,actorId,reason,action:'module_flags.network_backfill'});
  });
 }
