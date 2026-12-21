// Dedicated synthetic mapping-operations test; does not repeat legacy procedure exercises.
import {unlink} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import mssql from 'mssql';
import {translateSqlForProvider} from '../server/db-dialect.js';
import {newFixtureNames} from './lib/mssql-p0-harness.mjs';
import {createLocalP0Adapter} from './lib/mssql-p0-local-adapter.mjs';
import {runP0Attempt} from './lib/mssql-p0-attempt.mjs';
import {migrateP0Fixture} from './lib/mssql-p0-migrate.mjs';
import {seedAccessFixture} from './lib/mssql-single-org-access-fixture.mjs';
import {exerciseCompanyMappingOperations} from './lib/mssql-company-mapping-operations-exercise.mjs';

const [server,scratch]=process.argv.slice(2);if(!server||!scratch)throw Error('Verified server and owned fixture directory required.');
const directory=resolve(scratch),names=newFixtureNames(),intentPath=join(directory,`${names.database}.intent.json`);
const adapter=createLocalP0Adapter({scratch:{directory,sentinel:join(directory,'sentinel.txt')}});
const result=await runP0Attempt({names,server,intentPath,minFreeBytes:192*1024*1024,adapter,exercise:async fixture=>{
 await migrateP0Fixture({...fixture,driver:mssql});
 const admin=await new mssql.ConnectionPool({server:'127.0.0.1',database:names.database,user:names.migration,password:fixture.passwords.migration,options:{encrypt:true,trustServerCertificate:true},pool:{min:0,max:1}}).connect();
 const guard=`IF CONVERT(nvarchar(128),SERVERPROPERTY('ServerName'))<>N'${server}' OR DB_NAME()<>N'${names.database}' OR DB_ID()<>${fixture.observed.databaseId} OR NOT EXISTS(SELECT 1 FROM sys.extended_properties WHERE class=0 AND name=N'inattend_p0_marker' AND CONVERT(nvarchar(128),value)=N'${fixture.intent.marker}') THROW 51000,'Fixture identity mismatch',1;`;
 const execute=async(connection,sql,args=[])=>{const req=connection.request();args.forEach((v,i)=>req.input(`p${i}`,v));return (await req.query(`${guard}\n${translateSqlForProvider('mssql',sql)}`)).recordset||[]};
 const q=(sql,args)=>execute(admin,sql,args);
 try{const data=await seedAccessFixture(q,names);return await exerciseCompanyMappingOperations({q,execute,fixture,data})}finally{await admin.close()}
}});
await unlink(intentPath);console.log(JSON.stringify(result,null,2));
