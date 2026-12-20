-- Pre-projection guard. Expects @legacy_json, @staged_json and @membership_json.
IF ISJSON(@legacy_json) <> 1 OR ISJSON(@staged_json) <> 1 OR ISJSON(@membership_json) <> 1
  THROW 51100, 'Malformed checkpoint JSON.', 1;

DECLARE @snapshots TABLE (body NVARCHAR(MAX) NOT NULL);
INSERT @snapshots(body) VALUES (@legacy_json), (@staged_json);
IF EXISTS (
  SELECT 1 FROM @snapshots s
  WHERE LEFT(LTRIM(s.body), 1) <> N'{' OR (SELECT COUNT(*) FROM OPENJSON(s.body)) <> 2
     OR (SELECT COUNT(*) FROM OPENJSON(s.body) WHERE [key] COLLATE Latin1_General_100_BIN2 = N'format' AND DATALENGTH([key]) = 12 AND [type] = 1 AND [value] COLLATE Latin1_General_100_BIN2 = N'lossless-flag-strings-v1' AND DATALENGTH([value]) = 48) <> 1
     OR (SELECT COUNT(*) FROM OPENJSON(s.body) WHERE [key] COLLATE Latin1_General_100_BIN2 = N'rows' AND DATALENGTH([key]) = 8 AND [type] = 4) <> 1
)
  THROW 51101, 'Checkpoint envelope is ambiguous or unsupported.', 1;

DECLARE @flagRows TABLE (body NVARCHAR(MAX) NOT NULL);
IF EXISTS (SELECT 1 FROM @snapshots s CROSS APPLY OPENJSON(s.body, N'$.rows') r WHERE r.[type] <> 5)
  THROW 51102, 'Checkpoint flag rows must be objects.', 1;
INSERT @flagRows(body) SELECT r.[value] FROM @snapshots s CROSS APPLY OPENJSON(s.body, N'$.rows') r;
IF EXISTS (
  SELECT 1 FROM @flagRows r
  WHERE (SELECT COUNT(*) FROM OPENJSON(r.body)) <> 12
     OR EXISTS (SELECT 1 FROM OPENJSON(r.body) GROUP BY [key] COLLATE Latin1_General_100_BIN2 HAVING COUNT(*) <> 1)
     OR EXISTS (
       SELECT 1 FROM OPENJSON(r.body) p
       WHERE NOT EXISTS (
         SELECT 1 FROM (VALUES
           (N'id',128,0), (N'tenant_id',128,0), (N'company_id',128,1),
           (N'module_key',128,0), (N'is_entitled',0,2), (N'is_enabled',0,2),
           (N'mode_code',64,1), (N'effective_from',20,1), (N'disabled_reason',-1,1),
           (N'row_version',0,2), (N'updated_by',128,1), (N'updated_at',80,0)
         ) AS expected(name,max_bytes,kind)
         WHERE p.[key] COLLATE Latin1_General_100_BIN2 = expected.name
           AND DATALENGTH(p.[key]) = DATALENGTH(expected.name)
           AND ((expected.kind = 2 AND p.[type] = 2) OR (expected.kind = 1 AND p.[type] IN (0,1)) OR (expected.kind = 0 AND p.[type] = 1))
           AND (p.[type] <> 1 OR expected.max_bytes = -1 OR DATALENGTH(p.[value]) <= expected.max_bytes)
       )
       OR (p.[key] IN (N'is_entitled', N'is_enabled') AND p.[value] NOT IN (N'0', N'1'))
       OR (p.[key] = N'row_version' AND (TRY_CONVERT(INT, p.[value]) IS NULL OR TRY_CONVERT(INT, p.[value]) < 1 OR p.[value] <> CONVERT(NVARCHAR(20), TRY_CONVERT(INT, p.[value]))))
     )
)
  THROW 51103, 'Checkpoint flag row is ambiguous or exceeds the lossless boundary.', 1;

IF LEFT(LTRIM(@membership_json), 1) <> N'['
   OR EXISTS (SELECT 1 FROM OPENJSON(@membership_json) r WHERE r.[type] <> 5)
  THROW 51104, 'Checkpoint memberships must be an array of objects.', 1;
IF EXISTS (
  SELECT 1 FROM OPENJSON(@membership_json) r
  WHERE (SELECT COUNT(*) FROM OPENJSON(r.[value])) <> 2
     OR EXISTS (SELECT 1 FROM OPENJSON(r.[value]) GROUP BY [key] COLLATE Latin1_General_100_BIN2 HAVING COUNT(*) <> 1)
     OR EXISTS (
       SELECT 1 FROM OPENJSON(r.[value]) p
       WHERE NOT ((p.[key] COLLATE Latin1_General_100_BIN2 = N'company_id' AND DATALENGTH(p.[key]) = 20)
               OR (p.[key] COLLATE Latin1_General_100_BIN2 = N'tenant_id' AND DATALENGTH(p.[key]) = 18))
          OR p.[type] <> 1 OR DATALENGTH(p.[value]) > 128 OR NULLIF(LTRIM(RTRIM(p.[value])), N'') IS NULL
     )
)
  THROW 51105, 'Checkpoint membership is ambiguous or exceeds the lossless boundary.', 1;
