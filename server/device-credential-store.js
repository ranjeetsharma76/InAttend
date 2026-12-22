import {randomUUID} from 'node:crypto';

// Revoked hashes cannot match tokenHash(), which always returns hexadecimal.
// Each tombstone is unique, preserving the existing unique constraint.
export async function revokeSharedDeviceCredential(q,companyId,deviceId){
 await q("UPDATE device_credentials SET token_hash=? WHERE device_id=? AND company_id=? AND token_hash NOT LIKE 'revoked:%'",[`revoked:${randomUUID()}`,deviceId,companyId]);
}

export async function issueSharedDeviceCredential(q,companyId,deviceId,hash,now){
 const existing=await q('SELECT device_id FROM device_credentials WITH (UPDLOCK,HOLDLOCK) WHERE device_id=? AND company_id=?',[deviceId,companyId]);
 if(existing.length>1)throw new Error('Invalid device credential state.');
 if(existing.length)await q('UPDATE device_credentials SET token_hash=?,created_at=? WHERE device_id=? AND company_id=?',[hash,now,deviceId,companyId]);
 else await q('INSERT INTO device_credentials(device_id,company_id,token_hash,created_at) VALUES(?,?,?,?)',[deviceId,companyId,hash,now]);
}
