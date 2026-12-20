import {readFileSync} from 'node:fs';

export const FLAG_MAINT_V6_ROLLBACK_PROC='inattend_fm_v6_execute_rollback';
export const FLAG_MAINT_V6_OPERATOR_PROC='inattend_fm_v6_operator_rollback';
export const EXPECTED_FLAG_MAINT_V6_PROC_SHA256='12ecce72f998dd1e0f56f366ad78a8accb34342b07b700ee77ceaaad50a6ce4e';
export const EXPECTED_FLAG_MAINT_V6_OPERATOR_SHA256='3f8e31c38fe1d762798a1cf7d82d7bd5b31e9a8d2a276ba0690dd3e63a942489';

// Never sign an existing object; the SQL batch also enforces these checks.
export async function preflightFlagMaintRollbackV6(q){
 const rows=await q(`SELECT ISNULL(HAS_PERMS_BY_NAME(DB_NAME(),N'DATABASE',N'VIEW DEFINITION'),0) visible,
  CASE WHEN OBJECT_ID(N'dbo.inattend_fm_v6_execute_rollback') IS NOT NULL THEN 1 ELSE 0 END proc_exists,
  CASE WHEN OBJECT_ID(N'dbo.inattend_fm_v6_operator_rollback') IS NOT NULL THEN 1 ELSE 0 END operator_exists,
  CASE WHEN CERT_ID(N'inattend_flag_maint_v6_cert') IS NOT NULL THEN 1 ELSE 0 END cert_exists,
  CASE WHEN DATABASE_PRINCIPAL_ID(N'inattend_flag_maint_v6_signer') IS NOT NULL THEN 1 ELSE 0 END signer_exists`);
 const row=rows?.[0];
 if(!Array.isArray(rows)||rows.length!==1||![1,true].includes(row?.visible)||['proc_exists','operator_exists','cert_exists','signer_exists'].some(k=>![0,false].includes(row?.[k])))
  throw new Error('Migration 0108 requires visible metadata and no existing v6 objects.');
}

export const flagMaintRollbackV6Migration={
 version:108,name:'flag_rollback_v6',statements:[],
 async run(q,provider){
  if(provider==='mssql')await preflightFlagMaintRollbackV6(q);
  if(!['mssql','postgres'].includes(provider))return;
  const sql=readFileSync(new URL(`../../../migrations/${provider}/0108_flag_rollback_v6.sql`,import.meta.url),'utf8');
  for(const batch of sql.split(/^\s*GO\s*$/im).map(s=>s.trim()).filter(Boolean))await q(batch);
 }
};
