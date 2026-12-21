// Adapter-contract evidence only. Production must supply a separately trusted,
// authenticated, rollback-resistant inventory provider; none is configured here.
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const bad=reason=>({ok:false,reason});

function canonical(entries){
 if(!Array.isArray(entries)||!entries.length||entries.length>1000)return null;
 const ids=new Set(),targets=new Set(),databaseIds=new Set(),logins=new Set(),out=[];
 for(const e of entries){
  if(!e||!uuid.test(e.companyId||'')||!Number.isSafeInteger(e.databaseId)||e.databaseId<=4||
   !['server','database','runtimeLogin','bootstrapLogin'].every(k=>typeof e[k]==='string'&&e[k].length>0&&e[k].trim()===e[k]))return null;
  const x={companyId:e.companyId.toLowerCase(),server:e.server.toLowerCase(),database:e.database.toLowerCase(),databaseId:e.databaseId,runtimeLogin:e.runtimeLogin.toLowerCase(),bootstrapLogin:e.bootstrapLogin.toLowerCase()};
  const target=JSON.stringify([x.server,x.database]),databaseId=JSON.stringify([x.server,x.databaseId]),a=JSON.stringify([x.server,x.runtimeLogin]),b=JSON.stringify([x.server,x.bootstrapLogin]);
  if(ids.has(x.companyId)||targets.has(target)||databaseIds.has(databaseId)||a===b||logins.has(a)||logins.has(b))return null;
  ids.add(x.companyId);targets.add(target);databaseIds.add(databaseId);logins.add(a);logins.add(b);out.push(x);
 }
 return out.sort((a,b)=>a.companyId.localeCompare(b.companyId));
}

export async function verifyExternalCompanyInventory({adapter,installationId,observed,nowMs=Date.now(),maxAgeMs=86400000}){
 if(!uuid.test(installationId||'')||!Number.isSafeInteger(nowMs)||!Number.isSafeInteger(maxAgeMs)||maxAgeMs<=0)return bad('Invalid inventory request.');
 const expected=canonical(observed);if(!expected)return bad('Observed company inventory is invalid.');
 if(!adapter||typeof adapter.fetchVerifiedCompanyInventory!=='function')return bad('No authenticated external inventory adapter is configured.');
 let response;try{response=await adapter.fetchVerifiedCompanyInventory({installationId})}catch{return bad('External inventory could not be authenticated or read.')}
 const record=response?.record,when=typeof record?.updatedAt==='string'?Date.parse(record.updatedAt):NaN;
 if(response?.authenticated!==true||!record||record.version!==1||!Number.isSafeInteger(record.sequence)||record.sequence<1||
    typeof record.installationId!=='string'||record.installationId.toLowerCase()!==installationId.toLowerCase()||
    !Number.isFinite(when)||when>nowMs+60000||nowMs-when>maxAgeMs)return bad('External inventory provenance, target, or freshness is invalid.');
 const actual=canonical(record.companies);
 if(!actual||JSON.stringify(actual)!==JSON.stringify(expected))return bad('External inventory differs from the observed company bindings.');
 return {ok:true,mode:'authenticated-adapter-contract',sequence:record.sequence,count:actual.length};
}
