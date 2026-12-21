import test from 'node:test';
import assert from 'node:assert/strict';
import {createCompanyDatabaseRouter} from '../scripts/lib/mssql-company-database-routing.mjs';

const a='11111111-1111-4111-8111-111111111111',b='22222222-2222-4222-8222-222222222222';
const entries=[{companyId:a,server:'SQL',database:'A',login:'run_a'},{companyId:b,server:'SQL',database:'B',login:'run_b'}];
const identity=id=>({company_id:id,companies:[id]});

test('prototype verifies target server, database, login and company before work and closes connections',async()=>{
 let closed=0,worked=0;
 const open=async entry=>({query:async()=>[{server_name:entry.server,database_name:entry.database,login_name:entry.login,company_id:entry.companyId}],close:async()=>{closed++}});
 const route=createCompanyDatabaseRouter(entries,open);
 assert.equal(await route(identity(a),async()=>++worked),1);
 await assert.rejects(route({company_id:a,companies:[b]},async()=>++worked));
 await assert.rejects(route(identity('33333333-3333-4333-8333-333333333333'),async()=>++worked));
 const swapped=createCompanyDatabaseRouter(entries,async e=>({query:async()=>[{server_name:e.server,database_name:e.database,login_name:e.login,company_id:b}],close:async()=>{closed++}}));
 await assert.rejects(swapped(identity(a),async()=>++worked),/identity verification failed/);
 assert.equal(worked,1);assert.equal(closed,2);
});

test('prototype rejects duplicate company, database, or login mappings',()=>{
 const open=async()=>{};
 for(const changed of [{companyId:a},{database:'a'},{login:'RUN_A'}])
  assert.throws(()=>createCompanyDatabaseRouter([entries[0],{...entries[1],...changed}],open),/distinct/);
});
