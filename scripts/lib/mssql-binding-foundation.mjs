// Catalog evidence for the exact scope functions and one-company-per-principal key.
const hashes=Object.freeze({
 inattend_company_scope_authorized:['3c7735f3434fd86ac1461a8b6ded629171c30f99d908fa6e7427632b04858ecb','267992281ac4300bab679e280f2f98b6f57d5817562c888a5c1723b3267f0712'],
 inattend_tenant_scope_authorized:['5e98f5d18db8f8bbeb87c7fc0521ed80acb7b0b7004323564e65bdc910f4b256','917a4ecc392694ab2bace13439587c434ef53f4d77b45b525b73eb36ee888b90'],
 inattend_resolved_tenant:['3382d4781488157d5eb110e736dce8def6bbd198ef6b4a2ef32902c428a1f507','496051dcc15a6b5fee942736b5646de875e46c83db5b7796f6f6ba9c9c64c2a6'],
});

export async function inspectMssqlBindingFoundation(q){
 if(typeof q!=='function')return false;
 const rows=await q(`SELECT CASE WHEN ISNULL(HAS_PERMS_BY_NAME(DB_NAME(),N'DATABASE',N'VIEW DEFINITION'),0)=1
 AND (SELECT COUNT(*) FROM sys.objects o JOIN sys.sql_modules m ON m.object_id=o.object_id
 WHERE o.schema_id=SCHEMA_ID(N'dbo') AND o.type=N'IF' AND m.is_schema_bound=1 AND (
  (o.name=N'inattend_company_scope_authorized' AND LOWER(CONVERT(VARCHAR(64),HASHBYTES('SHA2_256',m.definition),2)) IN(N'${hashes.inattend_company_scope_authorized[0]}',N'${hashes.inattend_company_scope_authorized[1]}')) OR
  (o.name=N'inattend_tenant_scope_authorized' AND LOWER(CONVERT(VARCHAR(64),HASHBYTES('SHA2_256',m.definition),2)) IN(N'${hashes.inattend_tenant_scope_authorized[0]}',N'${hashes.inattend_tenant_scope_authorized[1]}')) OR
  (o.name=N'inattend_resolved_tenant' AND LOWER(CONVERT(VARCHAR(64),HASHBYTES('SHA2_256',m.definition),2)) IN(N'${hashes.inattend_resolved_tenant[0]}',N'${hashes.inattend_resolved_tenant[1]}'))))=3
 AND (SELECT COUNT(*) FROM sys.key_constraints k JOIN sys.indexes i ON i.object_id=k.parent_object_id AND i.index_id=k.unique_index_id
 JOIN sys.index_columns ic ON ic.object_id=i.object_id AND ic.index_id=i.index_id AND ic.key_ordinal=1
 JOIN sys.columns col ON col.object_id=ic.object_id AND col.column_id=ic.column_id
 WHERE k.parent_object_id=OBJECT_ID(N'dbo.inattend_company_principal_grants') AND k.type=N'PK' AND i.is_unique=1 AND i.is_disabled=0 AND i.has_filter=0
 AND col.name=N'principal_name' AND col.is_nullable=0 AND (SELECT COUNT(*) FROM sys.index_columns x WHERE x.object_id=i.object_id AND x.index_id=i.index_id AND x.key_ordinal>0)=1)=1
 THEN 1 ELSE 0 END AS safe`);
 return Array.isArray(rows)&&rows.length===1&&(rows[0]?.safe===1||rows[0]?.safe===true);
}
