import {readFileSync} from 'node:fs';

export const FLAG_CUTOVER_V7_HASHES=Object.freeze({
 inattend_fm_v7_record_checkpoint:'534756d781cfd80896c8f3a71b17432fa3d5b1d14b81a64cec50df60f0f0ca08',
 inattend_fm_v7_execute_cutover:'c42bd7609e1ae3a9211aaa993e0aed474b8f11c11fe1099ce98e6a596babc553',
});
export async function preflightFlagMaintCutoverV7(q){
 const rows=await q(`SELECT ISNULL(HAS_PERMS_BY_NAME(DB_NAME(),N'DATABASE',N'VIEW DEFINITION'),0) visible,
  CASE WHEN OBJECT_ID(N'dbo.inattend_fm_v7_record_checkpoint') IS NOT NULL THEN 1 ELSE 0 END checkpoint_exists,
  CASE WHEN OBJECT_ID(N'dbo.inattend_fm_v7_execute_cutover') IS NOT NULL THEN 1 ELSE 0 END cutover_exists,
  CASE WHEN CERT_ID(N'inattend_flag_cutover_v7_cert') IS NOT NULL THEN 1 ELSE 0 END cert_exists,
  CASE WHEN DATABASE_PRINCIPAL_ID(N'inattend_flag_cutover_v7_signer') IS NOT NULL THEN 1 ELSE 0 END signer_exists`);
 const r=rows?.[0];
 if(!Array.isArray(rows)||rows.length!==1||![1,true].includes(r?.visible)||['checkpoint_exists','cutover_exists','cert_exists','signer_exists'].some(k=>![0,false].includes(r?.[k])))
  throw new Error('Migration 0109 requires visible metadata and no existing v7 objects.');
}
export const flagMaintCutoverV7Migration={version:109,name:'flag_cutover_v7',statements:[],async run(q,provider){
 if(provider==='mssql')await preflightFlagMaintCutoverV7(q);
 if(!['mssql','postgres'].includes(provider))return;
 const sql=readFileSync(new URL(`../../../migrations/${provider}/0109_flag_cutover_v7.sql`,import.meta.url),'utf8');
 for(const batch of sql.split(/^\s*GO\s*$/im).map(s=>s.trim()).filter(Boolean))await q(batch);
}};
