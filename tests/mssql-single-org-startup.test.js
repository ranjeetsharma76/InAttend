import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {spawnSync} from 'node:child_process';
import {assertSingleOrgStartupClosed} from '../server/mssql-single-org-startup.js';

test('single-organization mode has an explicit closed startup gate',()=>{
 assert.doesNotThrow(()=>assertSingleOrgStartupClosed({DB_PROVIDER:'sqlite'}));
 assert.throws(()=>assertSingleOrgStartupClosed({DB_PROVIDER:'mssql',INATTEND_MSSQL_SINGLE_ORG:'true'}),/Invalid/);
 assert.throws(()=>assertSingleOrgStartupClosed({DB_PROVIDER:'sqlite',INATTEND_MSSQL_SINGLE_ORG:'1'}),/requires SQL Server/);
 assert.throws(()=>assertSingleOrgStartupClosed({DB_PROVIDER:'mssql',INATTEND_MSSQL_SINGLE_ORG:'1'}),/startup remains closed/);
});
test('startup checks the single-organization gate before opening the database',async()=>{
 const source=await readFile(new URL('../server/index.js',import.meta.url),'utf8');
 assert.ok(source.indexOf('assertSingleOrgStartupClosed();')>0);
 assert.ok(source.indexOf('assertSingleOrgStartupClosed();')<source.indexOf('await openDatabase('));
});
test('actual entry point rejects single-organization mode before connection or listen',()=>{
 const child=spawnSync(process.execPath,['server/index.js'],{encoding:'utf8',timeout:15000,windowsHide:true,env:{...process.env,NODE_ENV:'test',DB_PROVIDER:'mssql',INATTEND_MSSQL_DATABASE_PER_COMPANY:'',INATTEND_MSSQL_SINGLE_ORG:'1',DATABASE_URL:'invalid-fixture-url'}});
 assert.equal(child.status,1);assert.match(child.stderr,/single-organization startup remains closed/i);
});
