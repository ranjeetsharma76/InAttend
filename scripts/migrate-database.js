import {openDatabase} from '../server/database.js';

const provider=process.env.DB_PROVIDER;
const url=process.env.INATTEND_MIGRATION_DATABASE_URL;
if(!['postgres','mssql'].includes(provider)||!url){
 console.error('Set DB_PROVIDER to postgres or mssql and supply INATTEND_MIGRATION_DATABASE_URL using a migration-only identity.');
 process.exitCode=1;
}else{
 try{
  const db=await openDatabase({provider,url,schemaMode:'migrate'});
  try{console.log(`Migrations complete; schema version ${db.schemaVersion}.`)}finally{await db.close()}
 }catch(error){console.error(`Migration failed: ${error.message}`);process.exitCode=1}
}
