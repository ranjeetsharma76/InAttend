-- Replace SQL Server UNIQUE constraints on exact nullable column pairs with filtered unique indexes.
-- Fails closed on unexpected/ambiguous constraints or mismatched pre-existing index definitions.
-- Must be verified live on an isolated SQL Server with actual driver session settings before production use.
SET QUOTED_IDENTIFIER ON;
SET ANSI_NULLS ON;
DECLARE @tbl1 INT = OBJECT_ID(N'dbo.leave_ledger', N'U');
IF @tbl1 IS NULL THROW 51000, 'Table dbo.leave_ledger is missing.', 1;
DECLARE @unexpected1 INT = (
  SELECT COUNT(DISTINCT kc.object_id)
  FROM sys.key_constraints kc
  JOIN sys.index_columns ic ON ic.object_id = kc.parent_object_id AND ic.index_id = kc.unique_index_id AND ic.is_included_column = 0
  JOIN sys.columns c ON c.object_id = ic.object_id AND c.column_id = ic.column_id
  WHERE kc.type = 'UQ' AND kc.parent_object_id = @tbl1 AND c.name = N'idempotency_key'
    AND NOT EXISTS (
      SELECT 1
      FROM (
        SELECT COUNT(*) AS key_cnt,
               SUM(CASE WHEN ic2.key_ordinal = 1 AND c2.name = N'company_id' THEN 1 ELSE 0 END) AS k1,
               SUM(CASE WHEN ic2.key_ordinal = 2 AND c2.name = N'idempotency_key' THEN 1 ELSE 0 END) AS k2
        FROM sys.index_columns ic2
        JOIN sys.columns c2 ON c2.object_id = ic2.object_id AND c2.column_id = ic2.column_id
        WHERE ic2.object_id = kc.parent_object_id AND ic2.index_id = kc.unique_index_id AND ic2.is_included_column = 0
      ) chk
      WHERE chk.key_cnt = 2 AND chk.k1 = 1 AND chk.k2 = 1
    )
);
IF @unexpected1 > 0 THROW 51000, 'Unexpected UNIQUE constraint on dbo.leave_ledger.idempotency_key; manual review required.', 1;
DECLARE @exactCnt1 INT = (
  SELECT COUNT(*)
  FROM sys.key_constraints kc
  WHERE kc.type = 'UQ' AND kc.parent_object_id = @tbl1
    AND EXISTS (
      SELECT 1
      FROM (
        SELECT COUNT(*) AS key_cnt,
               SUM(CASE WHEN ic2.key_ordinal = 1 AND c2.name = N'company_id' THEN 1 ELSE 0 END) AS k1,
               SUM(CASE WHEN ic2.key_ordinal = 2 AND c2.name = N'idempotency_key' THEN 1 ELSE 0 END) AS k2
        FROM sys.index_columns ic2
        JOIN sys.columns c2 ON c2.object_id = ic2.object_id AND c2.column_id = ic2.column_id
        WHERE ic2.object_id = kc.parent_object_id AND ic2.index_id = kc.unique_index_id AND ic2.is_included_column = 0
      ) chk
      WHERE chk.key_cnt = 2 AND chk.k1 = 1 AND chk.k2 = 1
    )
);
IF @exactCnt1 > 1 THROW 51000, 'Multiple UNIQUE constraints match dbo.leave_ledger(company_id, idempotency_key).', 1;
DECLARE @idxId1 INT = (SELECT index_id FROM sys.indexes WHERE object_id = @tbl1 AND name = N'uq_leave_ledger_company_idempotency');
IF @idxId1 IS NOT NULL
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM sys.indexes i
    WHERE i.object_id = @tbl1 AND i.index_id = @idxId1
      AND i.is_unique = 1 AND i.has_filter = 1
      AND LOWER(REPLACE(REPLACE(REPLACE(i.filter_definition, N'(', N''), N')', N''), N' ', N'')) = N'[idempotency_key]isnotnull'
      AND (SELECT COUNT(*) FROM sys.index_columns ic WHERE ic.object_id = @tbl1 AND ic.index_id = @idxId1 AND ic.is_included_column = 0) = 2
      AND EXISTS (SELECT 1 FROM sys.index_columns ic JOIN sys.columns c ON c.object_id = ic.object_id AND c.column_id = ic.column_id WHERE ic.object_id = @tbl1 AND ic.index_id = @idxId1 AND ic.key_ordinal = 1 AND c.name = N'company_id')
      AND EXISTS (SELECT 1 FROM sys.index_columns ic JOIN sys.columns c ON c.object_id = ic.object_id AND c.column_id = ic.column_id WHERE ic.object_id = @tbl1 AND ic.index_id = @idxId1 AND ic.key_ordinal = 2 AND c.name = N'idempotency_key')
  )
    THROW 51000, 'Existing uq_leave_ledger_company_idempotency index does not match expected filtered unique definition.', 1;
END;
DECLARE @c1 SYSNAME, @s1 NVARCHAR(MAX);
IF @exactCnt1 = 1
BEGIN
  SELECT @c1 = kc.name
  FROM sys.key_constraints kc
  WHERE kc.type = 'UQ' AND kc.parent_object_id = @tbl1
    AND EXISTS (
      SELECT 1
      FROM (
        SELECT COUNT(*) AS key_cnt,
               SUM(CASE WHEN ic2.key_ordinal = 1 AND c2.name = N'company_id' THEN 1 ELSE 0 END) AS k1,
               SUM(CASE WHEN ic2.key_ordinal = 2 AND c2.name = N'idempotency_key' THEN 1 ELSE 0 END) AS k2
        FROM sys.index_columns ic2
        JOIN sys.columns c2 ON c2.object_id = ic2.object_id AND c2.column_id = ic2.column_id
        WHERE ic2.object_id = kc.parent_object_id AND ic2.index_id = kc.unique_index_id AND ic2.is_included_column = 0
      ) chk
      WHERE chk.key_cnt = 2 AND chk.k1 = 1 AND chk.k2 = 1
    );
  SET @s1 = N'ALTER TABLE dbo.leave_ledger DROP CONSTRAINT ' + QUOTENAME(@c1);
  EXEC(@s1);
END;
IF @idxId1 IS NULL
  CREATE UNIQUE INDEX uq_leave_ledger_company_idempotency ON dbo.leave_ledger(company_id, idempotency_key) WHERE idempotency_key IS NOT NULL;
GO
SET QUOTED_IDENTIFIER ON;
SET ANSI_NULLS ON;
DECLARE @tbl2 INT = OBJECT_ID(N'dbo.device_event_log', N'U');
IF @tbl2 IS NULL THROW 51000, 'Table dbo.device_event_log is missing.', 1;
DECLARE @unexpected2 INT = (
  SELECT COUNT(DISTINCT kc.object_id)
  FROM sys.key_constraints kc
  JOIN sys.index_columns ic ON ic.object_id = kc.parent_object_id AND ic.index_id = kc.unique_index_id AND ic.is_included_column = 0
  JOIN sys.columns c ON c.object_id = ic.object_id AND c.column_id = ic.column_id
  WHERE kc.type = 'UQ' AND kc.parent_object_id = @tbl2 AND c.name = N'external_id'
    AND NOT EXISTS (
      SELECT 1
      FROM (
        SELECT COUNT(*) AS key_cnt,
               SUM(CASE WHEN ic2.key_ordinal = 1 AND c2.name = N'device_id' THEN 1 ELSE 0 END) AS k1,
               SUM(CASE WHEN ic2.key_ordinal = 2 AND c2.name = N'external_id' THEN 1 ELSE 0 END) AS k2
        FROM sys.index_columns ic2
        JOIN sys.columns c2 ON c2.object_id = ic2.object_id AND c2.column_id = ic2.column_id
        WHERE ic2.object_id = kc.parent_object_id AND ic2.index_id = kc.unique_index_id AND ic2.is_included_column = 0
      ) chk
      WHERE chk.key_cnt = 2 AND chk.k1 = 1 AND chk.k2 = 1
    )
);
IF @unexpected2 > 0 THROW 51000, 'Unexpected UNIQUE constraint on dbo.device_event_log.external_id; manual review required.', 1;
DECLARE @exactCnt2 INT = (
  SELECT COUNT(*)
  FROM sys.key_constraints kc
  WHERE kc.type = 'UQ' AND kc.parent_object_id = @tbl2
    AND EXISTS (
      SELECT 1
      FROM (
        SELECT COUNT(*) AS key_cnt,
               SUM(CASE WHEN ic2.key_ordinal = 1 AND c2.name = N'device_id' THEN 1 ELSE 0 END) AS k1,
               SUM(CASE WHEN ic2.key_ordinal = 2 AND c2.name = N'external_id' THEN 1 ELSE 0 END) AS k2
        FROM sys.index_columns ic2
        JOIN sys.columns c2 ON c2.object_id = ic2.object_id AND c2.column_id = ic2.column_id
        WHERE ic2.object_id = kc.parent_object_id AND ic2.index_id = kc.unique_index_id AND ic2.is_included_column = 0
      ) chk
      WHERE chk.key_cnt = 2 AND chk.k1 = 1 AND chk.k2 = 1
    )
);
IF @exactCnt2 > 1 THROW 51000, 'Multiple UNIQUE constraints match dbo.device_event_log(device_id, external_id).', 1;
DECLARE @idxId2 INT = (SELECT index_id FROM sys.indexes WHERE object_id = @tbl2 AND name = N'uq_device_event_log_external_id');
IF @idxId2 IS NOT NULL
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM sys.indexes i
    WHERE i.object_id = @tbl2 AND i.index_id = @idxId2
      AND i.is_unique = 1 AND i.has_filter = 1
      AND LOWER(REPLACE(REPLACE(REPLACE(i.filter_definition, N'(', N''), N')', N''), N' ', N'')) = N'[external_id]isnotnull'
      AND (SELECT COUNT(*) FROM sys.index_columns ic WHERE ic.object_id = @tbl2 AND ic.index_id = @idxId2 AND ic.is_included_column = 0) = 2
      AND EXISTS (SELECT 1 FROM sys.index_columns ic JOIN sys.columns c ON c.object_id = ic.object_id AND c.column_id = ic.column_id WHERE ic.object_id = @tbl2 AND ic.index_id = @idxId2 AND ic.key_ordinal = 1 AND c.name = N'device_id')
      AND EXISTS (SELECT 1 FROM sys.index_columns ic JOIN sys.columns c ON c.object_id = ic.object_id AND c.column_id = ic.column_id WHERE ic.object_id = @tbl2 AND ic.index_id = @idxId2 AND ic.key_ordinal = 2 AND c.name = N'external_id')
  )
    THROW 51000, 'Existing uq_device_event_log_external_id index does not match expected filtered unique definition.', 1;
END;
DECLARE @c2 SYSNAME, @s2 NVARCHAR(MAX);
IF @exactCnt2 = 1
BEGIN
  SELECT @c2 = kc.name
  FROM sys.key_constraints kc
  WHERE kc.type = 'UQ' AND kc.parent_object_id = @tbl2
    AND EXISTS (
      SELECT 1
      FROM (
        SELECT COUNT(*) AS key_cnt,
               SUM(CASE WHEN ic2.key_ordinal = 1 AND c2.name = N'device_id' THEN 1 ELSE 0 END) AS k1,
               SUM(CASE WHEN ic2.key_ordinal = 2 AND c2.name = N'external_id' THEN 1 ELSE 0 END) AS k2
        FROM sys.index_columns ic2
        JOIN sys.columns c2 ON c2.object_id = ic2.object_id AND c2.column_id = ic2.column_id
        WHERE ic2.object_id = kc.parent_object_id AND ic2.index_id = kc.unique_index_id AND ic2.is_included_column = 0
      ) chk
      WHERE chk.key_cnt = 2 AND chk.k1 = 1 AND chk.k2 = 1
    );
  SET @s2 = N'ALTER TABLE dbo.device_event_log DROP CONSTRAINT ' + QUOTENAME(@c2);
  EXEC(@s2);
END;
IF @idxId2 IS NULL
  CREATE UNIQUE INDEX uq_device_event_log_external_id ON dbo.device_event_log(device_id, external_id) WHERE external_id IS NOT NULL;
GO
