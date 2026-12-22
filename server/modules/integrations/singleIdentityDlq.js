import {randomUUID} from 'node:crypto';
const fail=(message,status,code)=>Object.assign(new Error(message),{status,code});

export async function updateSingleIdentityDlq(q,{sessionTokenHash,company,actor,id,now,operation,reason='',errorCode='',errorMessage=''}){
 const sessions=await q("SELECT s.user_id FROM sessions s WITH (UPDLOCK,HOLDLOCK) JOIN users u ON u.id=s.user_id AND u.company_id=s.company_id WHERE s.token_hash=? AND s.user_id=? AND s.expires_at>? AND COALESCE(u.status,'Active')='Active'",[sessionTokenHash,actor,now]);
 if(sessions.length!==1)throw fail('The authenticated session is no longer active.',401,'SESSION_EXPIRED');
 const rows=await q('SELECT sync_run_id FROM integration_dlq WITH (UPDLOCK,HOLDLOCK) WHERE id=? AND company_id=? AND resolved=0',[id,company]);
 if(rows.length!==1)throw fail('Open quarantine item not found.',404,'NOT_FOUND');
 const runId=rows[0].sync_run_id;let changed;
 if(operation==='dismiss')changed=await q("UPDATE integration_dlq SET resolved=1,resolution_status='DISMISSED',resolution_reason=?,resolved_by=?,resolved_at=? OUTPUT INSERTED.id WHERE id=? AND company_id=? AND resolved=0",[reason,actor,now,id,company]);
 else if(operation==='resolved')changed=await q("UPDATE integration_dlq SET resolved=1,resolution_status='RETRIED',resolution_reason='Resolved on retry',resolved_by=?,resolved_at=?,retry_count=COALESCE(retry_count,0)+1 OUTPUT INSERTED.id WHERE id=? AND company_id=? AND resolved=0",[actor,now,id,company]);
 else if(operation==='failed')changed=await q('UPDATE integration_dlq SET error_code=?,error_message=?,retry_count=COALESCE(retry_count,0)+1 OUTPUT INSERTED.id WHERE id=? AND company_id=? AND resolved=0',[errorCode,String(errorMessage).slice(0,500),id,company]);
 else throw new Error('Invalid quarantine operation.');
 if(changed.length!==1)throw fail('Quarantine item changed; refresh and retry.',409,'VERSION_CONFLICT');
 const count=await q('SELECT COUNT(*) AS n FROM integration_dlq WITH (UPDLOCK,HOLDLOCK) WHERE company_id=? AND sync_run_id=? AND resolved=0',[company,runId]);
 if(count.length!==1)throw new Error('Invalid quarantine count.');
 const updated=await q('UPDATE integration_sync_runs SET dlq_count=? OUTPUT INSERTED.id WHERE id=? AND company_id=?',[Number(count[0].n),runId,company]);
 if(updated.length!==1)throw new Error('Quarantine sync run is unavailable.');
 if(operation==='dismiss')await q('INSERT INTO audit_events(id,company_id,actor_id,action,target_id,occurred_at) VALUES(?,?,?,?,?,?)',[randomUUID(),company,actor,'integration.dlq_dismissed',id,now]);
 return {id,syncRunId:runId,openCount:Number(count[0].n)};
}
