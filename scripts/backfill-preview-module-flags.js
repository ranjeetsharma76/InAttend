import {openDatabase} from '../server/database.js';
import {backfillSqliteModuleFlags} from '../server/modules/flags/sqliteFlagBackfill.js';

const arg=name=>{const index=process.argv.indexOf(name);return index<0?'':process.argv[index+1]||''};
if(process.env.NODE_ENV==='production'||process.env.INATTEND_PREVIEW!=='1'||!process.env.SQLITE_PATH){
 console.error('Preview-only: set INATTEND_PREVIEW=1 and an explicit SQLITE_PATH outside production.');process.exitCode=1;
}else{
 try{
  const db=await openDatabase({provider:'sqlite',sqlitePath:process.env.SQLITE_PATH,schemaMode:'verify'});
  try{const result=await backfillSqliteModuleFlags(db,{apply:process.argv.includes('--apply'),actorId:arg('--actor'),reason:arg('--reason')});console.log(JSON.stringify(result));}
  finally{await db.close()}
 }catch(error){console.error(`Preview module flag backfill failed: ${error.message}`);process.exitCode=1}
}
