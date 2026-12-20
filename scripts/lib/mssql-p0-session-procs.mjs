import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

export async function verifyP0SessionProcs({q,companyA,companyB,userA,userB}) {
 const insert=async(index,hash,user,company,expires,sessionId=randomUUID())=>{
  await q(index,'INSERT INTO sessions(token_hash,user_id,company_id,expires_at,session_id) VALUES(?,?,?,?,?)',[hash,user,company,expires,sessionId]);
  return sessionId;
 };
 const a='1'.repeat(64),b='2'.repeat(64),keep='3'.repeat(64),old='4'.repeat(64),expired='5'.repeat(64);
 await insert(1,a,userA,companyA,'2099-01-01T00:00:00.000Z');
 const id=await insert(2,b,userB,companyB,'2099-01-01T00:00:00.000Z');
 await assert.rejects(q(1,'EXEC dbo.inattend_revoke_user_sessions ?, ?',[userB,companyB]),error=>(error.number??error.originalError?.info?.number)===51000);
 assert.equal(Number((await q(2,'EXEC dbo.inattend_revoke_session_by_id ?, ?, ?',[id,companyB,userB]))[0].deleted_count),1);
 await insert(2,keep,userB,companyB,'2099-01-01T00:00:00.000Z');
 await insert(2,old,userB,companyB,'2099-01-01T00:00:00.000Z');
 assert.equal(Number((await q(2,'EXEC dbo.inattend_revoke_other_sessions ?, ?, ?',[userB,companyB,keep]))[0].deleted_count),1);
 await insert(2,expired,userB,companyB,'2000-01-01T00:00:00.000Z');
 assert.equal(Number((await q(2,'EXEC dbo.inattend_prune_expired_sessions ?, ?',['2026-01-01T00:00:00.000Z',companyB]))[0].deleted_count),1);
 assert.equal(Number((await q(2,'EXEC dbo.inattend_revoke_user_sessions ?, ?',[userB,companyB]))[0].deleted_count),1);
 assert.equal((await q(1,'SELECT token_hash FROM dbo.sessions WHERE token_hash=?',[a])).length,1,'other company session retained');
 return true;
}
