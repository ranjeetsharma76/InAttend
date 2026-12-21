import {randomUUID} from 'node:crypto';
import {lockNetworkFlagTables} from './networkFlagBackfill.js';
import {createFlagCheckpoint,rollbackFlagCheckpoint} from './sqliteFlagCheckpoint.js';
import {prepareMssqlFlagReads} from './mssqlFlagReads.js';
import {wrapMssqlFlagRw} from './mssqlFlagRwAdapter.js';

// SQL Server only until PostgreSQL has been exercised live. A checkpoint is
// not itself a cutover, and rollback requires an independently recorded event.
// Checkpoints use migration 0109 server-authoritative SPVC-signed validation; actor
// attribution is derived from ORIGINAL_LOGIN() inside SQL Server.
function validate(db,{actorId,reason,maintenanceConfirmed}){
 if(db.provider!=='mssql')throw new Error('Network checkpoint writes are verified only for SQL Server.');
 if(!maintenanceConfirmed)throw new Error('A quiesced maintenance window is required.');
 if(!String(actorId||'').trim()||String(actorId).length>64||!String(reason||'').trim()||String(reason).length>500)throw new Error('An operator and reason are required.');
}

export async function createNetworkFlagCheckpoint(db,options={}){
 validate(db,options);
 const checkpointId=randomUUID();
 return db.transaction(async q=>{
  const rows=await q('EXEC dbo.inattend_fm_v8_record_checkpoint ?, ?',[checkpointId,String(options.reason)]);
  const r=rows?.[0];
  if(!r)throw new Error('Checkpoint procedure returned no result.');
  return {checkpointId:r.checkpoint_id,flags:Number(r.flags),companies:Number(r.companies)};
 });
}

export async function rollbackNetworkFlags(db,options={}){
 validate(db,options);
 if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(options.checkpointId||'')))throw new Error('A valid checkpoint ID is required.');
 throw new Error('SQL Server module-flags rollback is disabled until checkpoint JSON validation is verified.');
}
