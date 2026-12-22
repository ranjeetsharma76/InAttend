// Compare visible database-level direct grants with the reviewed fresh-install
// plan. Callers must independently verify catalog visibility and effective
// server permissions, including module ownership chains.
export function reviewSingleIdentityGrants({plan,objects,directGrants,roles}){
 if(!Array.isArray(plan)||!Array.isArray(objects)||!Array.isArray(directGrants)||!Array.isArray(roles))throw new Error('Grant review metadata is incomplete.');
 const existing=new Set(objects.map(row=>`${row.schema_name}.${row.object_name}`.toLowerCase()));
 const expected=new Set(plan.filter(entry=>existing.has(entry.slice(entry.indexOf(':')+1).toLowerCase())).map(entry=>entry.toLowerCase()));
 const actual=new Set(),unexpected=[];
 for(const grant of directGrants){
  if(grant.class_desc==='DATABASE'&&grant.permission_name==='CONNECT'&&grant.state==='G')continue;
  if(grant.class_desc!=='OBJECT_OR_COLUMN'||grant.state!=='G'||grant.column_name){unexpected.push('non-object, column, denied or grant-option permission');continue}
  const key=`${grant.permission_name}:${grant.schema_name}.${grant.object_name}`.toLowerCase();
  if(actual.has(key)||!expected.has(key))unexpected.push(key);
  actual.add(key);
 }
 const missing=[...expected].filter(entry=>!actual.has(entry));
 if(roles.length||unexpected.length||missing.length)throw new Error(`Grant review mismatch: ${roles.length} database role memberships, ${unexpected.length} unexpected grants, ${missing.length} missing grants.`);
 return {objects:existing.size,directGrants:actual.size,databaseRoleMemberships:0};
}
