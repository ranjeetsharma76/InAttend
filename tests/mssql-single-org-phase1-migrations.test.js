import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {scopedOffboardingCleanupMigration} from '../server/modules/attendance/scopedOffboardingCleanupMigration.js';
import {singleOrgModuleFlagsMigration} from '../server/modules/flags/singleOrgModuleFlagsMigration.js';

test('new SQL Server migrations stage scoped cleanup and organization flag constraints',async()=>{
 const cleanup=await readFile(new URL('../migrations/mssql/0114_scoped_offboarding_cleanup.sql',import.meta.url),'utf8');
 const flags=await readFile(new URL('../migrations/mssql/0115_single_org_module_flags.sql',import.meta.url),'utf8');
 assert.equal(scopedOffboardingCleanupMigration.version,114);assert.equal(singleOrgModuleFlagsMigration.version,115);
 assert.equal((cleanup.match(/inattend_company_scope_authorized\(@company_id\)/g)||[]).length,3);
 assert.equal((cleanup.match(/REVOKE EXECUTE ON OBJECT::dbo\.inattend_scoped_/g)||[]).length,3);
 assert.match(flags,/FOREIGN KEY\(company_id,tenant_id\) REFERENCES dbo\.inattend_company_tenants\(company_id,tenant_id\)/);
 assert.match(flags,/tenant_id NVARCHAR\(64\) NOT NULL REFERENCES dbo\.inattend_tenants\(id\)/);
 for(const migration of [scopedOffboardingCleanupMigration,singleOrgModuleFlagsMigration]){const calls=[];await migration.run(async sql=>calls.push(sql),'sqlite');assert.equal(calls.length,0)}
});
