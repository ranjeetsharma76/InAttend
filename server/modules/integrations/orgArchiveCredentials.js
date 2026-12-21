// Resolve deployment-provided secret references without embedding credentials
// in the person-to-principal configuration. This is not a secret store.
export function resolveOrgArchiveCredentials(entries,env){
 const invalid=()=>new Error('Invalid organization SQL credential references.');
 if(!Array.isArray(entries)||!entries.length||!env||typeof env!=='object')throw invalid();
 const refs=new Set(),passwords=new Set();
 return entries.map(entry=>{
  const c=entry?.connection,ref=c?.passwordEnv;
  if(!c||typeof c!=='object'||Object.hasOwn(c,'password')||typeof ref!=='string'||!/^INATTEND_SQL_SECRET_[A-Z0-9_]{1,96}$/.test(ref)||refs.has(ref)||!Object.hasOwn(env,ref)||typeof env[ref]!=='string'||!env[ref]||passwords.has(env[ref]))throw invalid();
  refs.add(ref);passwords.add(env[ref]);const {passwordEnv,...connection}=c;
  return {...entry,connection:{...connection,password:env[ref]}};
 });
}

export async function resolveOrgArchiveCredentialsFromStore(entries,store){
 const invalid=()=>new Error('Invalid organization SQL credential references.');
 if(!Array.isArray(entries)||!entries.length||typeof store?.get!=='function')throw invalid();
 const refs=new Set(),passwords=new Set(),resolved=[];
 for(const entry of entries){
  const c=entry?.connection,ref=c?.secretRef;
  if(!c||typeof c!=='object'||Object.hasOwn(c,'password')||Object.hasOwn(c,'passwordEnv')||typeof ref!=='string'||!/^[a-z0-9][a-z0-9-]{0,79}$/.test(ref)||refs.has(ref))throw invalid();
  refs.add(ref);let password;try{password=await store.get(ref)}catch{throw invalid()}
  if(typeof password!=='string'||!password||passwords.has(password))throw invalid();
  passwords.add(password);const {secretRef,...connection}=c;resolved.push({...entry,connection:{...connection,password}});
 }
 return resolved;
}
