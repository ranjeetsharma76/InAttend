import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {companyMappingReadMigration} from '../server/modules/integrations/companyMappingReadMigration.js';

test('non-RLS mapping reader requires company and tenant scope and has no automatic grants',async()=>{
 const sql=await readFile(new URL('../migrations/mssql/0126_company_mapping_read.sql',import.meta.url),'utf8');
 assert.equal(companyMappingReadMigration.version,126);
 assert.match(sql,/inattend_company_scope_authorized\(@company\)/i);
 assert.match(sql,/inattend_tenant_scope_authorized\(@tenant\)/i);
 assert.match(sql,/UPDLOCK,HOLDLOCK/i);assert.match(sql,/@page_size>100/i);
 assert.match(sql,/REVOKE EXECUTE ON OBJECT::dbo\.inattend_list_company_integration_mappings FROM public/i);
 assert.doesNotMatch(sql,/CREATE\s+SECURITY\s+POLICY/i);
 assert.doesNotMatch(sql,/GRANT\s+EXECUTE\s+ON\s+OBJECT::dbo\.inattend_list_company_integration_mappings/i);
});
