import {parseCompanyConnectionConfig} from '../../shared/companyConnectionConfig.js';
// Read-only comparison; never returns configured connection strings or company IDs.
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function assessCompanyInventory(configured,observed,{verified=false}={}) {
 if(!verified||!Array.isArray(configured)||!Array.isArray(observed)||!configured.length||!observed.length)
  return {ok:false,reason:'Company inventory or visibility is incomplete.'};
 const normalize=values=>values.map(v=>typeof v==='string'?v.toLowerCase():'');
 const a=normalize(configured),b=normalize(observed);
 if([...a,...b].some(id=>!uuid.test(id))||new Set(a).size!==a.length||new Set(b).size!==b.length)
  return {ok:false,reason:'Company inventory contains invalid or duplicate IDs.'};
 const expected=new Set(a),actual=new Set(b);
 const missing=b.filter(id=>!expected.has(id)).length,extra=a.filter(id=>!actual.has(id)).length;
 return {ok:missing===0&&extra===0,configured:a.length,observed:b.length,missing,extra};
}

// Parse and compare identities without returning connection strings or secrets.
export function validateMssqlCompanyConnections({rawConfig,baseUrl,bootstrapUrl,parseMssql}={}) {
 try {
  const mapping=parseCompanyConnectionConfig(rawConfig);
  if(!mapping||typeof mapping!=='object'||Array.isArray(mapping)||!Object.keys(mapping).length||typeof parseMssql!=='function')throw Error();
  const values=[baseUrl,bootstrapUrl,...Object.values(mapping)];
  const principals=new Set();let target;
  for(const value of values){
   if(typeof value!=='string'||!value.trim())throw Error();
   const parsed=parseMssql(value), options=parsed.options||{};
   const canonical=v=>typeof v==='string'&&v.length>0&&v.trim()===v;
   const port=parsed.port===undefined||parsed.port===null?1433:parsed.port;
   if(!canonical(parsed.server)||!canonical(parsed.database)||!canonical(parsed.user)||typeof parsed.password!=='string'||!parsed.password.length||
      !Number.isInteger(port)||port<1||port>65535||(options.instanceName!==undefined&&!canonical(options.instanceName))||
      options.encrypt!==true||options.trustServerCertificate!==false)throw Error();
   const current=JSON.stringify([parsed.server.toLowerCase(),port,parsed.database.toLowerCase(),(options.instanceName||'').toLowerCase()]);
   const principal=parsed.user.toLowerCase();
   if((target&&target!==current)||principals.has(principal))throw Error();
   target=current;principals.add(principal);
  }
  return {ok:true,companies:Object.keys(mapping).length};
 }catch{return {ok:false,reason:'Company connections, distinct identities, target or TLS settings are invalid.'}}
}

export async function inspectMssqlCompanyInventory(q,rawConfig) {
 let mapping;
 try { mapping=parseCompanyConnectionConfig(rawConfig); } catch { return {ok:false,reason:'Company configuration is missing or invalid.'}; }
 if(!mapping||Array.isArray(mapping)||typeof mapping!=='object')return {ok:false,reason:'Company configuration is missing or invalid.'};
 const rows=await q(`SELECT HAS_PERMS_BY_NAME(DB_NAME(),N'DATABASE',N'VIEW DEFINITION') AS visible,
HAS_PERMS_BY_NAME(N'dbo.companies',N'OBJECT',N'SELECT') AS can_select,
(SELECT COUNT(*) FROM sys.security_predicates sp JOIN sys.security_policies p ON p.object_id=sp.object_id
 WHERE p.is_enabled=1 AND sp.predicate_type_desc=N'FILTER' AND sp.target_object_id=OBJECT_ID(N'dbo.companies')) AS active_filters`);
 const item=rows[0],yes=v=>v===1||v===true;
 if(rows.length!==1||!yes(item?.visible)||!yes(item?.can_select)||item?.active_filters!==0)
  return {ok:false,reason:'Unfiltered company inventory access cannot be verified.'};
 const companies=await q('SELECT id FROM dbo.companies');
 return assessCompanyInventory(Object.keys(mapping),companies.map(row=>row.id),{verified:true});
}
