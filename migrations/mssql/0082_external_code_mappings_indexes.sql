-- Ensure external_code_mappings filtered unique indexes exist when provisioned via database.js.
-- Matches migrations/mssql/0061_batch4_sftp_code_mappings_exports.sql.
-- Fails closed if the table is missing or an index with the target name has a mismatched definition.
SET QUOTED_IDENTIFIER ON;
SET ANSI_NULLS ON;
DECLARE @tbl INT = OBJECT_ID(N'dbo.external_code_mappings', N'U');
IF @tbl IS NULL THROW 51000, 'Table dbo.external_code_mappings is missing.', 1;

DECLARE @idxCompany INT = (SELECT index_id FROM sys.indexes WHERE object_id = @tbl AND name = N'uq_ecm_tenant_company_code');
IF @idxCompany IS NOT NULL
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM sys.indexes i
    WHERE i.object_id = @tbl AND i.index_id = @idxCompany
      AND i.is_unique = 1 AND i.has_filter = 1
      AND LOWER(REPLACE(REPLACE(REPLACE(i.filter_definition, N'(', N''), N')', N''), N' ', N'')) = N'[company_id]isnotnull'
      AND (SELECT COUNT(*) FROM sys.index_columns ic WHERE ic.object_id = @tbl AND ic.index_id = @idxCompany AND ic.is_included_column = 0) = 5
      AND EXISTS (SELECT 1 FROM sys.index_columns ic JOIN sys.columns c ON c.object_id = ic.object_id AND c.column_id = ic.column_id WHERE ic.object_id = @tbl AND ic.index_id = @idxCompany AND ic.key_ordinal = 1 AND c.name = N'tenant_id')
      AND EXISTS (SELECT 1 FROM sys.index_columns ic JOIN sys.columns c ON c.object_id = ic.object_id AND c.column_id = ic.column_id WHERE ic.object_id = @tbl AND ic.index_id = @idxCompany AND ic.key_ordinal = 2 AND c.name = N'company_id')
      AND EXISTS (SELECT 1 FROM sys.index_columns ic JOIN sys.columns c ON c.object_id = ic.object_id AND c.column_id = ic.column_id WHERE ic.object_id = @tbl AND ic.index_id = @idxCompany AND ic.key_ordinal = 3 AND c.name = N'external_source')
      AND EXISTS (SELECT 1 FROM sys.index_columns ic JOIN sys.columns c ON c.object_id = ic.object_id AND c.column_id = ic.column_id WHERE ic.object_id = @tbl AND ic.index_id = @idxCompany AND ic.key_ordinal = 4 AND c.name = N'category')
      AND EXISTS (SELECT 1 FROM sys.index_columns ic JOIN sys.columns c ON c.object_id = ic.object_id AND c.column_id = ic.column_id WHERE ic.object_id = @tbl AND ic.index_id = @idxCompany AND ic.key_ordinal = 5 AND c.name = N'external_code')
  )
    THROW 51000, 'Existing uq_ecm_tenant_company_code index does not match expected filtered unique definition.', 1;
END
ELSE
  CREATE UNIQUE INDEX uq_ecm_tenant_company_code
    ON dbo.external_code_mappings (tenant_id, company_id, external_source, category, external_code)
    WHERE company_id IS NOT NULL;
GO
SET QUOTED_IDENTIFIER ON;
SET ANSI_NULLS ON;
DECLARE @tbl INT = OBJECT_ID(N'dbo.external_code_mappings', N'U');
IF @tbl IS NULL THROW 51000, 'Table dbo.external_code_mappings is missing.', 1;

DECLARE @idxDefault INT = (SELECT index_id FROM sys.indexes WHERE object_id = @tbl AND name = N'uq_ecm_tenant_default_code');
IF @idxDefault IS NOT NULL
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM sys.indexes i
    WHERE i.object_id = @tbl AND i.index_id = @idxDefault
      AND i.is_unique = 1 AND i.has_filter = 1
      AND LOWER(REPLACE(REPLACE(REPLACE(i.filter_definition, N'(', N''), N')', N''), N' ', N'')) = N'[company_id]isnull'
      AND (SELECT COUNT(*) FROM sys.index_columns ic WHERE ic.object_id = @tbl AND ic.index_id = @idxDefault AND ic.is_included_column = 0) = 4
      AND EXISTS (SELECT 1 FROM sys.index_columns ic JOIN sys.columns c ON c.object_id = ic.object_id AND c.column_id = ic.column_id WHERE ic.object_id = @tbl AND ic.index_id = @idxDefault AND ic.key_ordinal = 1 AND c.name = N'tenant_id')
      AND EXISTS (SELECT 1 FROM sys.index_columns ic JOIN sys.columns c ON c.object_id = ic.object_id AND c.column_id = ic.column_id WHERE ic.object_id = @tbl AND ic.index_id = @idxDefault AND ic.key_ordinal = 2 AND c.name = N'external_source')
      AND EXISTS (SELECT 1 FROM sys.index_columns ic JOIN sys.columns c ON c.object_id = ic.object_id AND c.column_id = ic.column_id WHERE ic.object_id = @tbl AND ic.index_id = @idxDefault AND ic.key_ordinal = 3 AND c.name = N'category')
      AND EXISTS (SELECT 1 FROM sys.index_columns ic JOIN sys.columns c ON c.object_id = ic.object_id AND c.column_id = ic.column_id WHERE ic.object_id = @tbl AND ic.index_id = @idxDefault AND ic.key_ordinal = 4 AND c.name = N'external_code')
  )
    THROW 51000, 'Existing uq_ecm_tenant_default_code index does not match expected filtered unique definition.', 1;
END
ELSE
  CREATE UNIQUE INDEX uq_ecm_tenant_default_code
    ON dbo.external_code_mappings (tenant_id, external_source, category, external_code)
    WHERE company_id IS NULL;
GO
