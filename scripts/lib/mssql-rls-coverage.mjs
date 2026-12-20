// Catalog evidence is necessary but does not prove predicate implementation or
// effective permissions. Tables without scope keys need separate review.
import { EXCLUDED_RECURSIVE_OR_DENIED } from '../generate-mssql-rls-policy.mjs';

const protectedOperations = ['FILTER:', 'BLOCK:AFTER INSERT', 'BLOCK:AFTER UPDATE', 'BLOCK:BEFORE UPDATE', 'BLOCK:BEFORE DELETE'];
const normalize = value => typeof value === 'string' ? value.toLowerCase().replace(/[\[\]\s]/g, '') : '';
function matchesPredicate(definition, expected) {
  const value = normalize(definition);
  return value === expected || value === `(${expected})`;
}
export const isExpectedCompanyRootFilter = definition => matchesPredicate(definition,'dbo.inattend_company_scope_authorized(id)');

export function assessMssqlRlsCoverage(rows) {
  if (!Array.isArray(rows) || !rows.length) return { tableCount: 0, problems: ['Scoped table inventory is missing or not visible.'] };
  const tables = new Map();
  for (const row of rows) {
    if (!row || typeof row.table_name !== 'string' || !row.table_name || ![0, 1, false, true].includes(row.has_company) || ![0, 1, false, true].includes(row.has_tenant)) {
      return { tableCount: 0, problems: ['Scoped table inventory contains invalid metadata.'] };
    }
    const { table_name: name } = row;
    if (EXCLUDED_RECURSIVE_OR_DENIED.has(name) && name !== 'sessions') continue;
    if (row.has_company && ![0, 1, false, true].includes(row.company_nullable)) return { tableCount: 0, problems: [`${name}: company nullability is unknown.`] };
    const shape = name==='companies'&&!row.has_company&&!row.has_tenant?'root':`${Number(row.has_company)}${Number(row.has_tenant)}${row.has_company ? Number(row.company_nullable) : 0}`;
    if (!['root','100', '101', '110', '111', '010'].includes(shape)) return { tableCount: 0, problems: [`${name}: invalid scope keys.`] };
    const table = tables.get(name) || { shape, predicates: new Set() };
    if (table.shape !== shape) return { tableCount: 0, problems: [`${name}: inconsistent scope metadata.`] };
    tables.set(name, table);
    const expected = shape==='root'?'dbo.inattend_company_scope_authorized(id)': ['100', '101', '110'].includes(shape) ? 'dbo.inattend_company_scope_authorized(company_id)'
      : shape === '111' ? 'dbo.inattend_tenant_or_company_authorized(company_id,tenant_id)'
        : 'dbo.inattend_tenant_scope_authorized(tenant_id)';
    if ((row.is_enabled === true || row.is_enabled === 1) && matchesPredicate(row.predicate_definition, expected)) {
      table.predicates.add(`${row.predicate_type || ''}:${row.operation || ''}`);
    }
  }
  const problems = [], verifiedTables = [];
  if (!tables.size) problems.push('No scoped tables were visible for assessment.');
  for (const [name, table] of tables) {
    if (table.shape === '101' && name !== 'sessions') problems.push(`${name}: nullable company scope needs a reviewed shared-row design.`);
    const missing = protectedOperations.filter(op => !table.predicates.has(op));
    if (missing.length) problems.push(`${name}: ${missing.join(', ')}`);
    if (!missing.length && (table.shape !== '101' || name === 'sessions')) verifiedTables.push(name);
  }
  return { tableCount: tables.size, problems, verifiedTables };
}

export async function collectMssqlRlsCoverage(q) {
  const visibility = await q("SELECT HAS_PERMS_BY_NAME(DB_NAME(), N'DATABASE', N'VIEW DEFINITION') AS visible");
  if (visibility.length !== 1 || ![true, 1].includes(visibility[0]?.visible)) {
    return { tableCount: 0, problems: ['Database-wide policy metadata visibility is missing or unverified.'] };
  }
  const rows = await q(`SELECT t.name AS table_name,
  CONVERT(int,CASE WHEN c.object_id IS NULL THEN 0 ELSE 1 END) AS has_company,
  CONVERT(int,CASE WHEN tenant.object_id IS NULL THEN 0 ELSE 1 END) AS has_tenant,
  c.is_nullable AS company_nullable,
  p.is_enabled, sp.predicate_type_desc AS predicate_type, sp.operation_desc AS operation, sp.predicate_definition
FROM sys.tables t JOIN sys.schemas s ON s.schema_id=t.schema_id AND s.name=N'dbo'
LEFT JOIN sys.columns c ON c.object_id=t.object_id AND c.name=N'company_id'
LEFT JOIN sys.columns tenant ON tenant.object_id=t.object_id AND tenant.name=N'tenant_id'
LEFT JOIN sys.security_predicates sp ON sp.target_object_id=t.object_id
LEFT JOIN sys.security_policies p ON p.object_id=sp.object_id
WHERE t.is_ms_shipped=0 AND (c.object_id IS NOT NULL OR tenant.object_id IS NOT NULL OR t.name=N'companies')
ORDER BY t.name`);
  return assessMssqlRlsCoverage(rows);
}
