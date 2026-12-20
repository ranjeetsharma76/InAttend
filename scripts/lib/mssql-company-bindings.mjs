import {parseCompanyConnectionConfig} from '../../shared/companyConnectionConfig.js';
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// This checks configured identities, not completeness of the global inventory.
// Each scope probe runs in one transaction under its actual company principal.
export async function inspectMssqlCompanyBindings(rawConfig,openRuntime,parseMssql){
 let mapping;
 try{mapping=parseCompanyConnectionConfig(rawConfig)}catch{return {ok:false,checked:0,failed:0}}
 if(typeof openRuntime!=='function'||typeof parseMssql!=='function')return {ok:false,checked:0,failed:0};
 let checked=0,failed=0;
 for(const [company,url] of Object.entries(mapping)){
  let db,valid=false;
  try{
   const principal=parseMssql(url)?.user;
   if(typeof principal!=='string'||!principal)throw new Error('Missing principal');
   db=await openRuntime(url);
   if(typeof db.scopedTransaction!=='function')throw new Error('Scoped transaction unavailable');
   valid=await db.scopedTransaction({company_id:company,companies:[company]},async q=>{
    const identity=await q('SELECT USER_NAME() AS principal_name');
    const authorized=await q('SELECT permitted AS authorized FROM dbo.inattend_company_scope_authorized(?)',[company]);
    const tenant=await q('SELECT tenant_id FROM dbo.inattend_resolved_tenant()');
    if(identity?.length!==1||typeof identity[0].principal_name!=='string'||identity[0].principal_name.toLowerCase()!==principal.toLowerCase()||
       authorized?.length!==1||![1,true].includes(authorized[0].authorized)||tenant?.length!==1||!uuid.test(tenant[0]?.tenant_id||''))return false;
    const scopedTenant=await q('SELECT permitted AS authorized FROM dbo.inattend_tenant_scope_authorized(?)',[tenant[0].tenant_id]);
    const own=await q('SELECT id FROM dbo.companies WHERE id=?',[company]);
    const others=await q('SELECT TOP (1) id FROM dbo.companies WHERE id<>?',[company]);
    return scopedTenant?.length===1&&[1,true].includes(scopedTenant[0].authorized)&&own?.length===1&&
      typeof own[0].id==='string'&&own[0].id.toLowerCase()===company&&Array.isArray(others)&&others.length===0;
   });
  }catch{valid=false}
  finally{if(db)try{await db.close()}catch{valid=false}}
  checked++;if(!valid)failed++;
 }
 return {ok:checked>0&&failed===0,checked,failed};
}
