// Review only: ensures fixture-compatible procedures refer to the expected local objects.
// This does not verify the referenced objects' definitions or dynamic execution chains.
const expected=Object.freeze({
 inattend_company_discover_login:['inattend_company_scope_authorized','users'],
 inattend_company_discover_session:['inattend_company_scope_authorized','sessions','users'],
 inattend_company_discover_logout:['inattend_company_scope_authorized','sessions','users'],
 inattend_company_discover_roleCompanies:['inattend_company_scope_authorized','role_assignments'],
});

export async function inspectCompanyDiscoveryDependencies(adminQuery){
 if(typeof adminQuery!=='function')return {ok:false,dependenciesChecked:0};
 const rows=await adminQuery("SELECT p.name AS proc_name,d.referenced_server_name,d.referenced_database_name,d.referenced_schema_name,d.referenced_entity_name,d.referenced_id,d.is_ambiguous,d.is_caller_dependent FROM sys.sql_expression_dependencies d JOIN sys.procedures p ON p.object_id=d.referencing_id JOIN sys.schemas s ON s.schema_id=p.schema_id WHERE s.name=N'dbo' AND p.name IN (N'inattend_company_discover_login',N'inattend_company_discover_session',N'inattend_company_discover_logout',N'inattend_company_discover_roleCompanies')");
 if(!Array.isArray(rows)||!rows.length)return {ok:false,dependenciesChecked:0};
 const found=new Map(Object.keys(expected).map(k=>[k,new Set()]));
 for(const r of rows){
  if(!Object.hasOwn(expected,r.proc_name)||r.referenced_server_name!==null||r.referenced_database_name!==null||r.referenced_schema_name!=='dbo'||
     typeof r.referenced_entity_name!=='string'||!Number.isSafeInteger(r.referenced_id)||r.referenced_id<=0||![0,false].includes(r.is_ambiguous)||![0,false].includes(r.is_caller_dependent))return {ok:false,dependenciesChecked:rows.length};
  const set=found.get(r.proc_name);if(set.has(r.referenced_entity_name))return {ok:false,dependenciesChecked:rows.length};set.add(r.referenced_entity_name);
 }
 const ok=Object.entries(expected).every(([name,refs])=>found.get(name).size===refs.length&&refs.every(ref=>found.get(name).has(ref)));
 return {ok,dependenciesChecked:rows.length};
}
