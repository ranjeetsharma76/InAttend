import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';

// Synthetic, marker-guarded database only; the temporary grants are revoked.
export async function exerciseAuditImmutability({q,execute,runtime,fixture,data}){
 const principal=fixture.intent.names.runtime,id=randomUUID(),next=randomUUID();
 await q('INSERT INTO audit_events(id,company_id,actor_id,action,target_id,occurred_at) VALUES(?,?,?,?,?,?)',[id,data.companies[0],data.users[0],'fixture.created',id,data.now]);
 await q(`GRANT SELECT,UPDATE,DELETE ON dbo.audit_events TO [${principal}]`);
 try{
  await assert.rejects(execute(runtime,'UPDATE dbo.audit_events SET action=? WHERE id=?',['changed',id]),/audit events are append-only/i);
  await assert.rejects(execute(runtime,'DELETE FROM dbo.audit_events WHERE id=?',[id]),/audit events are append-only/i);
  await execute(runtime,'INSERT INTO audit_events(id,company_id,actor_id,action,target_id,occurred_at) VALUES(?,?,?,?,?,?)',[next,data.companies[0],data.users[0],'fixture.inserted',next,data.now]);
  assert.equal((await q('SELECT action FROM audit_events WHERE id=?',[id]))[0].action,'fixture.created');
  return {restrictedUpdateAndDeleteBlocked:true,insertStillAllowed:true};
 }finally{await q(`REVOKE SELECT,UPDATE,DELETE ON dbo.audit_events FROM [${principal}]`)}
}
