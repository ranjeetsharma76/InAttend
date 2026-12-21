import {readFileSync} from 'node:fs';

export const FLAG_OPERATOR_V8_HASHES=Object.freeze({
 inattend_fm_v8_record_checkpoint:'717d6557a4ddd6508daf2f5203c82cae9bfa2669ee0789ad32f271d2ad2f36c3',
 inattend_fm_v8_execute_cutover:'29c01738be76e92330ac972ef85dd36e4c3a40c84a2f5f5ade7395c85f57d465',
 inattend_fm_v8_operator_rollback:'2cc8042b771e2e3e55bc5dd03929a9777a609243f1aee0b1a958ebbf2e1672ab',
});
export async function preflightFlagOperatorV8(q){
 const rows=await q(`SELECT ISNULL(HAS_PERMS_BY_NAME(DB_NAME(),N'DATABASE',N'VIEW DEFINITION'),0) visible,
  CASE WHEN OBJECT_ID(N'dbo.inattend_fm_v8_record_checkpoint') IS NOT NULL THEN 1 ELSE 0 END checkpoint_exists,
  CASE WHEN OBJECT_ID(N'dbo.inattend_fm_v8_execute_cutover') IS NOT NULL THEN 1 ELSE 0 END cutover_exists,
  CASE WHEN OBJECT_ID(N'dbo.inattend_fm_v8_operator_rollback') IS NOT NULL THEN 1 ELSE 0 END rollback_exists,
  CASE WHEN CERT_ID(N'inattend_flag_operator_v8_cert') IS NOT NULL THEN 1 ELSE 0 END cert_exists,
  CASE WHEN DATABASE_PRINCIPAL_ID(N'inattend_flag_operator_v8_signer') IS NOT NULL THEN 1 ELSE 0 END signer_exists`);
 const r=rows?.[0];
 if(!Array.isArray(rows)||rows.length!==1||![1,true].includes(r?.visible)||['checkpoint_exists','cutover_exists','rollback_exists','cert_exists','signer_exists'].some(k=>![0,false].includes(r?.[k])))
  throw new Error('Migration 0110 requires visible metadata and no existing v8 objects.');
}
export const flagOperatorV8Migration={version:110,name:'flag_operator_uuid_guard',statements:[],async run(q,provider){
 if(provider==='mssql')await preflightFlagOperatorV8(q);
 if(!['mssql','postgres'].includes(provider))return;
 const sql=readFileSync(new URL(`../../../migrations/${provider}/0110_flag_operator_uuid_guard.sql`,import.meta.url),'utf8');
 for(const batch of sql.split(/^\s*GO\s*$/im).map(s=>s.trim()).filter(Boolean))await q(batch);
}};
