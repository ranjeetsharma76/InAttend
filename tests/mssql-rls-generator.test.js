import test from 'node:test';
import assert from 'node:assert/strict';
import { classifyTables, buildMssqlRlsPolicySql } from '../scripts/generate-mssql-rls-policy.mjs';

test('RLS policy generator classifies tables, excludes recursive/counter tables, splits pre-auth to BLOCK-only, and flags sessions', () => {
  const tables = [
    { table_name: 'employees' },
    { table_name: 'punches' },
    { table_name: 'users' },
    { table_name: 'external_code_mappings' },
    { table_name: 'inattend_company_principal_grants' },
    { table_name: 'inattend_company_tenants' },
    { table_name: 'inattend_bootstrap_counters' },
    { table_name: 'inattend_bootstrap_admin_state' },
    { table_name: 'tenant_module_flags_v2' },
    { table_name: 'sessions' },
    { table_name: 'companies' },
  ];
  const cols = [
    { table_name: 'employees', col_name: 'company_id', is_nullable: 0, type_name: 'nvarchar' },
    { table_name: 'punches', col_name: 'company_id', is_nullable: 0, type_name: 'nvarchar' },
    { table_name: 'users', col_name: 'company_id', is_nullable: 0, type_name: 'nvarchar' },
    { table_name: 'external_code_mappings', col_name: 'company_id', is_nullable: 1, type_name: 'nvarchar' },
    { table_name: 'external_code_mappings', col_name: 'tenant_id', is_nullable: 0, type_name: 'nvarchar' },
    { table_name: 'inattend_company_principal_grants', col_name: 'company_id', is_nullable: 0, type_name: 'nvarchar' },
    { table_name: 'inattend_company_tenants', col_name: 'company_id', is_nullable: 0, type_name: 'nvarchar' },
    { table_name: 'tenant_module_flags_v2', col_name: 'company_id', is_nullable: 1, type_name: 'nvarchar' },
    { table_name: 'tenant_module_flags_v2', col_name: 'tenant_id', is_nullable: 0, type_name: 'nvarchar' },
    { table_name: 'sessions', col_name: 'company_id', is_nullable: 1, type_name: 'nvarchar' },
  ];
  const classified = classifyTables(tables, cols);
  assert.deepEqual(classified.companyNotNull.map(t => t.name), ['punches']);
  assert.deepEqual(classified.preauthBlockOnly.map(t => t.name), ['employees', 'users']);
  assert.deepEqual(classified.companyNullableWithTenant.map(t => t.name), ['external_code_mappings']);
  assert.equal(classified.excluded.length, 6);
  assert.deepEqual(classified.unkeyed.map(t => t.name), ['companies']);

  const sql = buildMssqlRlsPolicySql(classified);
  assert.match(sql, /WITH \(STATE = OFF, SCHEMABINDING = ON\)/);
  assert.match(sql, /ADD FILTER PREDICATE dbo\.inattend_company_scope_authorized\(company_id\) ON dbo\.\[punches\]/);
  assert.doesNotMatch(sql, /ADD FILTER PREDICATE[^\n]*ON dbo\.\[employees\]/);
  assert.doesNotMatch(sql, /ADD FILTER PREDICATE[^\n]*ON dbo\.\[users\]/);
  assert.match(sql, /CREATE SECURITY POLICY dbo\.inattend_preauth_block_rls_policy/);
  assert.match(sql, /ADD BLOCK PREDICATE dbo\.inattend_company_scope_authorized\(company_id\) ON dbo\.\[users\] AFTER INSERT/);
  assert.match(sql, /BEFORE DELETE/);
  assert.match(sql, /dbo\.inattend_tenant_or_company_authorized\(company_id, tenant_id\) ON dbo\.\[external_code_mappings\]/);
  assert.match(sql, /dbo\.inattend_tenant_or_company_authorized\(company_id, tenant_id\) ON dbo\.\[external_code_mappings\] BEFORE UPDATE/);
  assert.match(sql, /dbo\.inattend_tenant_or_company_authorized\(company_id, tenant_id\) ON dbo\.\[external_code_mappings\] BEFORE DELETE/);
  assert.match(sql, /sessions.*HIGH RISK/);
  assert.match(sql, /ADD FILTER PREDICATE dbo\.inattend_company_scope_authorized\(company_id\) ON dbo\.sessions/);
  assert.match(sql, /ADD FILTER PREDICATE dbo\.inattend_company_scope_authorized\(id\) ON dbo\.companies/);
  assert.match(sql, /dbo\.inattend_company_scope_authorized\(id\) ON dbo\.companies BEFORE DELETE/);
  assert.doesNotMatch(sql, /ON dbo\.\[inattend_company_principal_grants\]/);
  assert.doesNotMatch(sql, /ON dbo\.\[inattend_bootstrap_counters\]/);
  assert.doesNotMatch(sql, /GRANT\s+/i);

  const fullFilter = classifyTables(tables, cols, { includePreauthFilter: true });
  assert.deepEqual(fullFilter.preauthBlockOnly.map(t=>t.name), ['employees','users']);
  assert.deepEqual(fullFilter.companyNotNull.map(t => t.name), ['punches']);
  assert.match(buildMssqlRlsPolicySql(fullFilter), /ADD FILTER PREDICATE[^\n]*ON dbo\.\[users\]/);
  assert.match(buildMssqlRlsPolicySql(fullFilter), /CREATE SECURITY POLICY dbo\.inattend_preauth_block_rls_policy/);
});

test('RLS policy generator refuses nullable company_id tables missing tenant_id', () => {
  const classified = classifyTables(
    [{ table_name: 'mystery_shared' }],
    [{ table_name: 'mystery_shared', col_name: 'company_id', is_nullable: 1, type_name: 'nvarchar' }]
  );
  assert.throws(() => buildMssqlRlsPolicySql(classified), /manual policy design/);
});

test('RLS policy generator refuses unsafe catalog table identifiers',()=>{
  const classified=classifyTables([{table_name:'x]; DROP TABLE users;--'}],[]);
  assert.throws(()=>buildMssqlRlsPolicySql(classified),/invalid table names/);
});
