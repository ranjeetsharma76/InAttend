import {isAbsolute} from 'node:path';
import {createManagedSqlSetup} from '../../server/setup-mssql-managed-login.js';

const [directory,id]=process.argv.slice(2);
if(!directory||!isAbsolute(directory)||!id||!/^[a-f0-9]{32}$/.test(id)||process.argv.length!==4){
 console.error('Usage: node recover-managed-setup.mjs <absolute-secret-directory> <receipt-id>');process.exitCode=2;
}else{
 try{const result=await createManagedSqlSetup({directory}).recover(id);console.log(`Temporary SQL setup login ${result.username} removed.`)}
 catch{console.error('Cleanup could not be confirmed. Use the original Windows setup account with SQL Server sysadmin access and inspect the server and protected receipt.');process.exitCode=1}
}
