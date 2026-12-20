// Restricted operator primitive. The caller supplies a real SQL transaction and
// an append-only audit writer using the same q; this is not a runtime endpoint.
const metadataSql=`SELECT HAS_PERMS_BY_NAME(DB_NAME(),N'DATABASE',N'VIEW DEFINITION') AS visible,
 (SELECT COUNT(*) FROM sys.security_predicates sp JOIN sys.security_policies p ON p.object_id=sp.object_id
  WHERE p.is_enabled=1 AND sp.target_object_id IN (OBJECT_ID(N'dbo.companies'),OBJECT_ID(N'dbo.inattend_bootstrap_counters'))) AS active_policies,
 (SELECT COUNT(*) FROM sys.triggers t JOIN sys.crypt_properties cp ON cp.major_id=t.object_id AND cp.class=1 AND cp.crypt_type=N'SPVC'
  JOIN sys.certificates c ON c.thumbprint=cp.thumbprint AND c.name=N'inattend_bc_cert'
  WHERE t.object_id=OBJECT_ID(N'dbo.tr_inattend_companies_bc',N'TR') AND t.parent_id=OBJECT_ID(N'dbo.companies',N'U') AND t.is_disabled=0) AS healthy_trigger`;
function count(value){
 if(!(typeof value==='number'||typeof value==='bigint'||typeof value==='string'&&/^\d+$/.test(value)))throw new Error('Counter evidence is invalid.');
 const n=Number(value);if(!Number.isSafeInteger(n)||n<0)throw new Error('Counter evidence is invalid.');return n;
}
async function metadata(q){
 const rows=await q(metadataSql),row=rows?.[0];
 if(!Array.isArray(rows)||rows.length!==1||![1,true].includes(row?.visible)||row?.active_policies!==0||row?.healthy_trigger!==1)
  throw new Error('Unfiltered company data and healthy signed trigger cannot be verified.');
}
export async function reconcileMssqlCompanyCounter({transaction,audit,reason}={}){
 if(typeof transaction!=='function'||typeof audit!=='function'||typeof reason!=='string'||reason.trim().length<8||reason.length>500)
  throw new Error('A transaction, audit writer and reconciliation reason are required.');
 return transaction(async q=>{
  await metadata(q);
  // Table lock prevents company writes until the counter and audit commit.
  const source=await q('SELECT COUNT_BIG(*) AS company_count FROM dbo.companies WITH (TABLOCKX,HOLDLOCK)');
  await metadata(q);
  const current=await q('SELECT company_count FROM dbo.inattend_bootstrap_counters WITH (UPDLOCK,HOLDLOCK) WHERE id=1');
  if(source?.length!==1||current?.length!==1)throw new Error('Counter evidence is incomplete.');
  const actual=count(source[0].company_count),before=count(current[0].company_count);
  if(actual===before)return {changed:false,companyCount:actual};
  const updated=await q("UPDATE dbo.inattend_bootstrap_counters SET company_count=?,updated_at=CONVERT(NVARCHAR(40),SYSUTCDATETIME(),127)+N'Z' WHERE id=1 AND company_count=?; SELECT @@ROWCOUNT AS affected",[actual,before]);
  if(updated?.length!==1||updated[0].affected!==1)throw new Error('Counter changed during reconciliation.');
  if(await audit(q,{before,after:actual,reason:reason.trim()})!==true)throw new Error('Reconciliation audit was not recorded.');
  await metadata(q);
  return {changed:true,companyCount:actual};
 });
}
