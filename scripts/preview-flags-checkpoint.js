import {openDatabase} from '../server/database.js';
import {createSqliteFlagCheckpoint,rollbackSqliteFlags} from '../server/modules/flags/sqliteFlagCheckpoint.js';

const arg=name=>{const i=process.argv.indexOf(name);return i<0?'':process.argv[i+1]||''};
const create=process.argv.includes('--checkpoint'),rollback=arg('--rollback');
if(process.env.NODE_ENV==='production'||process.env.INATTEND_PREVIEW!=='1'||!process.env.SQLITE_PATH||create===Boolean(rollback)){
 console.error('Preview only: set INATTEND_PREVIEW=1 and SQLITE_PATH, then choose --checkpoint or --rollback <id> with --actor and --reason. Stop the preview first.');process.exitCode=1;
}else{
 try{
  const db=await openDatabase({provider:'sqlite',sqlitePath:process.env.SQLITE_PATH,schemaMode:'verify'});
  try{
   const options={actorId:arg('--actor'),reason:arg('--reason')};
   const result=create?await createSqliteFlagCheckpoint(db,options):await rollbackSqliteFlags(db,{...options,checkpointId:rollback});
   console.log(JSON.stringify(result));
  }finally{await db.close()}
 }catch(error){console.error(`Preview flag checkpoint operation failed: ${error.message}`);process.exitCode=1}
}
