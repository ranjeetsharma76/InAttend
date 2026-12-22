import {readFileSync} from 'node:fs';

export const selfOvertimeMultiplierMigration={version:142,name:'self_overtime_multiplier',statements:[],async run(q,provider){
 if(provider==='sqlite'){
  await q('ALTER TABLE overtime_requests ADD COLUMN pay_multiplier NUMERIC');
  return;
 }
 if(!['mssql','postgres'].includes(provider))throw new Error('Unsupported overtime migration provider.');
 const sql=readFileSync(new URL(`../../../migrations/${provider}/0142_self_overtime_multiplier.sql`,import.meta.url),'utf8');
 await q(sql);
}};
