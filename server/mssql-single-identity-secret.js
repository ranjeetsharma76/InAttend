import {randomBytes} from 'node:crypto';
import {isAbsolute} from 'node:path';
import {createWindowsOrgSecretStore} from './modules/integrations/windowsOrgSecretStore.js';

const fail=()=>new Error('The SQL application credential could not be protected or recovered for this Windows account.');
export async function protectSingleIdentityConnection(identities,directory,storeFactory=createWindowsOrgSecretStore){
 if(!identities?.applicationLogin||!Array.isArray(identities.envLines)||typeof directory!=='string'||!isAbsolute(directory)||/[\r\n]/.test(directory))throw fail();
 const matches=identities.envLines.filter(line=>line.startsWith('DATABASE_URL='));
 if(matches.length!==1||!matches[0].slice(13))throw fail();
 const connection=matches[0].slice(13),reference=`sql-app-${randomBytes(16).toString('hex')}`,store=storeFactory({directory});
 await store.put(reference,connection);
 if(await store.get(reference)!==connection)throw fail();
 return {...identities,envLines:[...identities.envLines.filter(line=>!line.startsWith('DATABASE_URL=')),`INATTEND_SQL_SECRET_DIR_B64=${Buffer.from(directory,'utf8').toString('base64')}`,`INATTEND_SQL_SECRET_REF=${reference}`]};
}

export async function resolveSingleIdentityConnection(env=process.env,storeFactory=createWindowsOrgSecretStore){
 const reference=env.INATTEND_SQL_SECRET_REF;
 if(!reference)return env.DATABASE_URL;
 let directory=env.INATTEND_SQL_SECRET_DIR;
 if(env.INATTEND_SQL_SECRET_DIR_B64){const raw=env.INATTEND_SQL_SECRET_DIR_B64,decoded=Buffer.from(raw,'base64');if(decoded.toString('base64')!==raw||decoded.length>4096)throw fail();directory=decoded.toString('utf8')}
 if(env.DB_PROVIDER!=='mssql'||env.INATTEND_SINGLE_SQL_IDENTITY!=='1'||env.DATABASE_URL||typeof directory!=='string'||!isAbsolute(directory)||/[\r\n]/.test(directory)||!/^[a-z0-9][a-z0-9-]{0,79}$/.test(reference))throw fail();
 const result=await storeFactory({directory}).get(reference);
 if(typeof result!=='string'||!result.trim())throw fail();
 return result;
}
