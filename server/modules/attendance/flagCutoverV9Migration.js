import {readFileSync} from 'node:fs';
export const FLAG_CUTOVER_V9_HASH='75e5bf718c63252e013c043338d3c26897a6c9bebdc6737f9c80d004a2d71b3b';
export async function preflightFlagCutoverV9(q){
 const rows=await q(`SELECT ISNULL(HAS_PERMS_BY_NAME(DB_NAME(),N'DATABASE',N'VIEW DEFINITION'),0) visible,
 CASE WHEN OBJECT_ID(N'dbo.inattend_fm_v9_execute_cutover') IS NOT NULL THEN 1 ELSE 0 END proc_exists,
 CASE WHEN CERT_ID(N'inattend_flag_cutover_v9_cert') IS NOT NULL THEN 1 ELSE 0 END cert_exists,
 CASE WHEN DATABASE_PRINCIPAL_ID(N'inattend_flag_cutover_v9_signer') IS NOT NULL THEN 1 ELSE 0 END signer_exists`);
 const row=rows?.[0];
 if(!Array.isArray(rows)||rows.length!==1||![1,true].includes(row?.visible)||['proc_exists','cert_exists','signer_exists'].some(key=>![0,false].includes(row?.[key])))
  throw new Error('Migration 0111 requires visible metadata and no existing v9 objects.');
}
export const flagCutoverV9Migration={version:111,name:'flag_cutover_fk_guard',statements:[],async run(q,provider){
 if(provider==='mssql')await preflightFlagCutoverV9(q);
 if(!['mssql','postgres'].includes(provider))return;
 const sql=readFileSync(new URL(`../../../migrations/${provider}/0111_flag_cutover_fk_guard.sql`,import.meta.url),'utf8');
 for(const batch of sql.split(/^\s*GO\s*$/im).map(s=>s.trim()).filter(Boolean))await q(batch);
}};
