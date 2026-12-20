import {openDatabase} from '../server/database.js';
import {backfillNetworkModuleFlags} from '../server/modules/flags/networkFlagBackfill.js';

const provider=process.env.DB_PROVIDER,url=process.env.INATTEND_MIGRATION_DATABASE_URL;
const arg=name=>{const i=process.argv.indexOf(name);return i<0?'':process.argv[i+1]||''};
if(!['postgres','mssql'].includes(provider)||!url){
 console.error('Set DB_PROVIDER and INATTEND_MIGRATION_DATABASE_URL to the approved migration identity.');process.exitCode=1;
}else{
 try{
  const db=await openDatabase({provider,url,schemaMode:'verify'});
  try{
   const result=await backfillNetworkModuleFlags(db,{apply:process.argv.includes('--apply'),actorId:arg('--actor'),reason:arg('--reason'),maintenanceConfirmed:process.env.INATTEND_FLAG_BACKFILL_MAINTENANCE==='1'});
   console.log(JSON.stringify({...result,cutoverPerformed:false}));
  }finally{await db.close()}
 }catch(error){console.error(`Network module flag backfill failed: ${error.message}`);process.exitCode=1}
}
