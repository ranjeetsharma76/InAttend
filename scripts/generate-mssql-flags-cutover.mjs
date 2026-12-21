// Review-only generator for the F-05 SQL Server 2022 tenant_module_flags(tenant_id) FK cutover & rollback SQL.
// Fails closed on missing catalog visibility, active RLS, ambiguous/composite/disabled/untrusted/unexpected FKs.
// Never connects to SQL Server and never weakens DENY ... TO public in 0071/0073/0080.
// Usage: node scripts/generate-mssql-flags-cutover.mjs [--rollback]
import { pathToFileURL } from 'node:url';

function visibilityAndRlsGuardSql() {
  return [
    '  -- Security policies can belong to another schema; table-only visibility is insufficient.',
    '  IF ISNULL(HAS_PERMS_BY_NAME(DB_NAME(), N\'DATABASE\', N\'VIEW DEFINITION\'), 0) <> 1',
    '     OR ISNULL(HAS_PERMS_BY_NAME(N\'dbo.tenant_module_flags\', N\'OBJECT\', N\'VIEW DEFINITION\'), 0) <> 1',
    '     OR ISNULL(HAS_PERMS_BY_NAME(N\'dbo.companies\', N\'OBJECT\', N\'VIEW DEFINITION\'), 0) <> 1',
    '     OR ISNULL(HAS_PERMS_BY_NAME(N\'dbo.inattend_tenants\', N\'OBJECT\', N\'VIEW DEFINITION\'), 0) <> 1',
    '     OR ISNULL(HAS_PERMS_BY_NAME(N\'dbo.inattend_company_tenants\', N\'OBJECT\', N\'VIEW DEFINITION\'), 0) <> 1',
    '  BEGIN',
    '    THROW 51003, \'Cutover blocked: database-wide and table VIEW DEFINITION catalog visibility are required.\', 1;',
    '  END;',
    '  IF EXISTS (',
    '    SELECT 1',
    '    FROM sys.security_predicates sp',
    '    INNER JOIN sys.security_policies p ON p.object_id = sp.object_id',
    '    WHERE p.is_enabled = 1',
    '      AND sp.target_object_id IN (',
    '        OBJECT_ID(N\'dbo.tenant_module_flags\'),',
    '        OBJECT_ID(N\'dbo.companies\'),',
    '        OBJECT_ID(N\'dbo.inattend_tenants\'),',
    '        OBJECT_ID(N\'dbo.inattend_company_tenants\')',
    '      )',
    '  )',
    '  BEGIN',
    '    THROW 51004, \'Cutover blocked: active RLS policy detected on preflight source table(s). Unfiltered completeness cannot be established.\', 1;',
    '  END;',
  ];
}

function lockSourceTablesSql() {
  return [
    '  -- Hold exclusive locks across validation and FK replacement (DBA maintenance window still required to exclude concurrent DDL).',
    '  DECLARE @lk1 INT = (SELECT COUNT(*) FROM dbo.tenant_module_flags WITH (TABLOCKX, HOLDLOCK));',
    '  DECLARE @lk2 INT = (SELECT COUNT(*) FROM dbo.companies WITH (TABLOCKX, HOLDLOCK));',
    '  DECLARE @lk3 INT = (SELECT COUNT(*) FROM dbo.inattend_tenants WITH (TABLOCKX, HOLDLOCK));',
    '  DECLARE @lk4 INT = (SELECT COUNT(*) FROM dbo.inattend_company_tenants WITH (TABLOCKX, HOLDLOCK));',
  ];
}

function inspectAndReplaceFkSql({ expectedFrom, expectedTo }) {
  return [
    '  DECLARE @fkCount INT = 0, @existingFk NVARCHAR(128), @fkSchema NVARCHAR(128), @fkTable NVARCHAR(128), @fkCol NVARCHAR(128);',
    '  DECLARE @fkDisabled BIT = 1, @fkNotTrusted BIT = 1, @fkColCount INT = 0;',
    '  DECLARE @fkDeleteAction INT = -1, @fkUpdateAction INT = -1, @fkNotForReplication BIT = 1;',
    '  SELECT @fkCount = COUNT(*)',
    '  FROM sys.foreign_keys fk',
    '  INNER JOIN sys.foreign_key_columns fkc ON fkc.constraint_object_id = fk.object_id',
    '  INNER JOIN sys.columns col ON col.object_id = fkc.parent_object_id AND col.column_id = fkc.parent_column_id',
    '  WHERE fk.parent_object_id = OBJECT_ID(N\'dbo.tenant_module_flags\') AND col.name = N\'tenant_id\';',
    '  IF ISNULL(@fkCount, 0) <> 1',
    '  BEGIN',
    '    THROW 51005, \'Cutover blocked: expected exactly 1 foreign key on dbo.tenant_module_flags(tenant_id).\', 1;',
    '  END;',
    '  SELECT',
    '    @existingFk = fk.name,',
    '    @fkSchema = OBJECT_SCHEMA_NAME(fk.referenced_object_id),',
    '    @fkTable = OBJECT_NAME(fk.referenced_object_id),',
    '    @fkCol = rc.name,',
    '    @fkDisabled = fk.is_disabled,',
    '    @fkNotTrusted = fk.is_not_trusted,',
    '    @fkDeleteAction = fk.delete_referential_action,',
    '    @fkUpdateAction = fk.update_referential_action,',
    '    @fkNotForReplication = fk.is_not_for_replication,',
    '    @fkColCount = (SELECT COUNT(*) FROM sys.foreign_key_columns x WHERE x.constraint_object_id = fk.object_id)',
    '  FROM sys.foreign_keys fk',
    '  INNER JOIN sys.foreign_key_columns fkc ON fkc.constraint_object_id = fk.object_id',
    '  INNER JOIN sys.columns col ON col.object_id = fkc.parent_object_id AND col.column_id = fkc.parent_column_id',
    '  INNER JOIN sys.columns rc ON rc.object_id = fkc.referenced_object_id AND rc.column_id = fkc.referenced_column_id',
    '  WHERE fk.parent_object_id = OBJECT_ID(N\'dbo.tenant_module_flags\') AND col.name = N\'tenant_id\';',
    '  IF @existingFk IS NULL OR ISNULL(@fkColCount, 0) <> 1 OR ISNULL(@fkSchema, N\'\') <> N\'dbo\' OR ISNULL(@fkCol, N\'\') <> N\'id\' OR ISNULL(@fkDisabled, 1) <> 0 OR ISNULL(@fkNotTrusted, 1) <> 0',
    '  BEGIN',
    '    THROW 51005, \'Cutover blocked: existing tenant_id FK must be single-column, enabled, trusted, and reference dbo.<table>(id).\', 1;',
    '  END;',
    '  IF ISNULL(@fkDeleteAction, -1) <> 0 OR ISNULL(@fkUpdateAction, -1) <> 0 OR ISNULL(@fkNotForReplication, 1) <> 0',
    '    THROW 51005, \'Cutover blocked: FK actions must be NO ACTION and enforced for replication.\', 1;',
    `  IF ISNULL(@fkTable, N'') NOT IN (N'${expectedFrom}', N'${expectedTo}')`,
    '  BEGIN',
    '    THROW 51005, \'Cutover blocked: existing tenant_id FK references an unexpected table.\', 1;',
    '  END;',
    `  IF @fkTable = N'${expectedFrom}'`,
    '  BEGIN',
    '    DECLARE @dropSql NVARCHAR(MAX) = N\'ALTER TABLE dbo.tenant_module_flags DROP CONSTRAINT \' + QUOTENAME(@existingFk) + N\';\';',
    '    EXEC sp_executesql @dropSql;',
    '    ALTER TABLE dbo.tenant_module_flags WITH CHECK',
    `      ADD CONSTRAINT fk_tmf_tenant FOREIGN KEY (tenant_id) REFERENCES dbo.${expectedTo}(id);`,
    '  END;',
  ];
}

export function buildMssqlFkCutoverSql({ mode = 'forward' } = {}) {
  if (!['forward', 'rollback'].includes(mode)) {
    throw new Error(`Unsupported mode: ${mode}. Use "forward" or "rollback".`);
  }

  if (mode === 'rollback') {
    return [
      '-- REVIEW ONLY: Rollback F-05 tenant_module_flags(tenant_id) FK from dbo.inattend_tenants back to legacy dbo.companies.',
      '-- Run as dbo / approved migration identity with sqlcmd -I (SET QUOTED_IDENTIFIER ON;) in a maintenance window.',
      '-- Does NOT modify tenant_module_flags rows or weaken 0071/0073/0080 DENY ... TO public.',
      'SET QUOTED_IDENTIFIER ON;',
      'SET XACT_ABORT ON;',
      'GO',
      'BEGIN TRANSACTION;',
      ...visibilityAndRlsGuardSql(),
      ...lockSourceTablesSql(),
      ...visibilityAndRlsGuardSql(),
      '  IF EXISTS (',
      '    SELECT 1 FROM dbo.tenant_module_flags f WITH (HOLDLOCK)',
      '    WHERE NOT EXISTS (SELECT 1 FROM dbo.companies c WITH (HOLDLOCK) WHERE c.id = f.tenant_id)',
      '  )',
      '  BEGIN',
      '    THROW 51002, \'Rollback blocked: tenant_module_flags contains tenant_id values not present in dbo.companies.\', 1;',
      '  END;',
      '  -- The same identifier existing in both tables does not prove the same owner.',
      '  IF EXISTS (SELECT 1 FROM dbo.inattend_company_tenants m WITH (HOLDLOCK) GROUP BY m.tenant_id HAVING COUNT(DISTINCT m.company_id)>1)',
      '    THROW 51006, \'Rollback blocked: shared tenants require separately verified reconciliation.\', 1;',
      '  IF EXISTS (SELECT 1 FROM dbo.tenant_module_flags f WITH (HOLDLOCK)',
      '    WHERE (f.company_id IS NOT NULL AND (f.company_id COLLATE Latin1_General_100_BIN2<>f.tenant_id COLLATE Latin1_General_100_BIN2 OR DATALENGTH(f.company_id)<>DATALENGTH(f.tenant_id)))',
      '       OR (SELECT COUNT(*) FROM dbo.inattend_company_tenants m WITH (HOLDLOCK)',
      '          JOIN dbo.inattend_tenants t WITH (HOLDLOCK) ON t.id COLLATE Latin1_General_100_BIN2=m.tenant_id COLLATE Latin1_General_100_BIN2 AND DATALENGTH(t.id)=DATALENGTH(m.tenant_id)',
      '          WHERE m.company_id COLLATE Latin1_General_100_BIN2=f.tenant_id COLLATE Latin1_General_100_BIN2 AND DATALENGTH(m.company_id)=DATALENGTH(f.tenant_id)',
      '            AND m.tenant_id COLLATE Latin1_General_100_BIN2=f.tenant_id COLLATE Latin1_General_100_BIN2 AND DATALENGTH(m.tenant_id)=DATALENGTH(f.tenant_id)',
      '            AND t.status COLLATE Latin1_General_100_BIN2=N\'Active\' AND DATALENGTH(CONVERT(NVARCHAR(100),t.status))=12)<>1)',
      '    THROW 51006, \'Rollback blocked: flag ownership or active tenant mapping requires separately verified reconciliation.\', 1;',
      ...inspectAndReplaceFkSql({ expectedFrom: 'inattend_tenants', expectedTo: 'companies' }),
      'COMMIT TRANSACTION;',
      'GO',
    ].join('\n');
  }

  return [
    '-- REVIEW ONLY: F-05 cutover for dbo.tenant_module_flags(tenant_id) FK (legacy companies -> inattend_tenants).',
    '-- Run as dbo / approved migration identity with sqlcmd -I (SET QUOTED_IDENTIFIER ON;) in a maintenance window.',
    '-- Prerequisites: run inspect-tenant-data.js --via-proc --strict and approve all company->tenant mappings.',
    '-- Does NOT weaken DENY ... TO public in 0071/0073/0080. Zero data deleted.',
    'SET QUOTED_IDENTIFIER ON;',
    'SET XACT_ABORT ON;',
    'GO',
    'BEGIN TRANSACTION;',
    ...visibilityAndRlsGuardSql(),
    ...lockSourceTablesSql(),
    ...visibilityAndRlsGuardSql(),
    '  IF EXISTS (',
    '    SELECT 1 FROM dbo.companies c WITH (HOLDLOCK)',
    '    WHERE NOT EXISTS (SELECT 1 FROM dbo.inattend_company_tenants m WITH (HOLDLOCK) WHERE m.company_id = c.id)',
    '  )',
    '  BEGIN',
    '    THROW 51001, \'Cutover blocked: unmapped companies exist in dbo.inattend_company_tenants.\', 1;',
    '  END;',
    '  IF EXISTS (',
    '    SELECT 1 FROM dbo.inattend_tenants t WITH (HOLDLOCK) WHERE ISNULL(t.status, N\'\') <> N\'Active\'',
    '  )',
    '  BEGIN',
    '    THROW 51001, \'Cutover blocked: non-Active tenants exist in dbo.inattend_tenants.\', 1;',
    '  END;',
    '  IF EXISTS (SELECT 1 FROM dbo.inattend_company_tenants m WITH (HOLDLOCK) GROUP BY m.tenant_id HAVING COUNT(DISTINCT m.company_id)>1)',
    '    THROW 51006, \'Cutover blocked: shared tenants require separately verified module-flag reconciliation.\', 1;',
    '  IF EXISTS (',
    '    SELECT 1 FROM dbo.tenant_module_flags f WITH (HOLDLOCK)',
    '    WHERE NOT EXISTS (SELECT 1 FROM dbo.inattend_tenants t WITH (HOLDLOCK) WHERE t.id = f.tenant_id)',
    '  )',
    '  BEGIN',
    '    THROW 51001, \'Cutover blocked: tenant_module_flags contains tenant_id values missing from dbo.inattend_tenants.\', 1;',
    '  END;',
    '  -- A legacy FK-only swap cannot prove a remapped tenant_id retains the same entitlement owner.',
    '  IF EXISTS (SELECT 1 FROM sys.foreign_keys fk INNER JOIN sys.foreign_key_columns fkc ON fkc.constraint_object_id=fk.object_id',
    '    INNER JOIN sys.columns c ON c.object_id=fkc.parent_object_id AND c.column_id=fkc.parent_column_id',
    '    WHERE fk.parent_object_id=OBJECT_ID(N\'dbo.tenant_module_flags\') AND fk.referenced_object_id=OBJECT_ID(N\'dbo.companies\') AND c.name=N\'tenant_id\')',
    '  AND EXISTS (SELECT 1 FROM dbo.tenant_module_flags f WITH (HOLDLOCK)',
    '    WHERE NOT EXISTS (SELECT 1 FROM dbo.inattend_company_tenants m WITH (HOLDLOCK)',
    '      WHERE m.company_id COLLATE Latin1_General_100_BIN2=f.tenant_id COLLATE Latin1_General_100_BIN2',
    '        AND DATALENGTH(m.company_id)=DATALENGTH(f.tenant_id)',
    '        AND m.tenant_id COLLATE Latin1_General_100_BIN2=f.tenant_id COLLATE Latin1_General_100_BIN2',
    '        AND DATALENGTH(m.tenant_id)=DATALENGTH(f.tenant_id)))',
    '    THROW 51006, \'Cutover blocked: legacy flag ownership requires separately verified tenant reconciliation.\', 1;',
    ...inspectAndReplaceFkSql({ expectedFrom: 'companies', expectedTo: 'inattend_tenants' }),
    'COMMIT TRANSACTION;',
    'GO',
  ].join('\n');
}

function main() {
  const rollback = process.argv.includes('--rollback');
  console.log(buildMssqlFkCutoverSql({ mode: rollback ? 'rollback' : 'forward' }));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}
