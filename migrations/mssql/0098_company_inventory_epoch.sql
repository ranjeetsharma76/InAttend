-- Migration 0098: Monotonic company inventory epoch counter + genuine hash-chained attestation.
-- Additive only (does NOT edit applied 0097). Protected by DENY ... TO public.
-- Detects same-count DELETE+INSERT company replacement even while company RLS is enabled.
SET QUOTED_IDENTIFIER ON;
SET ANSI_NULLS ON;
GO
IF OBJECT_ID(N'dbo.inattend_company_inventory_state', N'U') IS NULL
BEGIN
  CREATE TABLE dbo.inattend_company_inventory_state (
    id INT NOT NULL PRIMARY KEY CHECK (id = 1),
    change_version BIGINT NOT NULL CHECK (change_version >= 0),
    company_count BIGINT NOT NULL CHECK (company_count >= 0),
    updated_at NVARCHAR(40) NOT NULL
  );
END;
GO
IF NOT EXISTS (SELECT 1 FROM dbo.inattend_company_inventory_state WHERE id = 1)
BEGIN
  INSERT INTO dbo.inattend_company_inventory_state(id, change_version, company_count, updated_at)
  SELECT 1, 0, COUNT_BIG(*), CONVERT(NVARCHAR(40), SYSUTCDATETIME(), 127) + N'Z'
  FROM dbo.companies;
END;
GO
IF OBJECT_ID(N'dbo.inattend_company_inventory_chain', N'U') IS NULL
BEGIN
  CREATE TABLE dbo.inattend_company_inventory_chain (
    attestation_id NVARCHAR(64) NOT NULL PRIMARY KEY REFERENCES dbo.inattend_company_inventory_attestations(id),
    sequence_no BIGINT NOT NULL UNIQUE CHECK (sequence_no >= 1),
    change_version_at BIGINT NOT NULL CHECK (change_version_at >= 0),
    previous_entry_hash NVARCHAR(64) NULL,
    entry_hash NVARCHAR(64) NOT NULL
  );
END;
GO
IF OBJECT_ID(N'dbo.tr_inattend_cic_append_only', N'TR') IS NULL
EXEC(N'CREATE TRIGGER dbo.tr_inattend_cic_append_only
ON dbo.inattend_company_inventory_chain
AFTER UPDATE, DELETE
AS
BEGIN
  SET NOCOUNT ON;
  THROW 51000, ''Company inventory attestation chain is append-only.'', 1;
END;');
GO
DENY SELECT, INSERT, UPDATE, DELETE ON dbo.inattend_company_inventory_state TO public;
DENY SELECT, INSERT, UPDATE, DELETE ON dbo.inattend_company_inventory_chain TO public;
GO
DECLARE @cert sysname = N'inattend_inv_cert', @signer sysname = N'inattend_inv_signer';
IF CERT_ID(@cert) IS NOT NULL
BEGIN
  IF NOT EXISTS (SELECT 1 FROM sys.certificates WHERE name = @cert AND pvt_key_encryption_type = N'NA')
     OR DATABASE_PRINCIPAL_ID(@signer) IS NULL
     OR NOT EXISTS (
       SELECT 1 FROM sys.triggers t
         JOIN sys.crypt_properties cp ON cp.major_id = t.object_id AND cp.class = 1 AND cp.crypt_type = N'SPVC'
         JOIN sys.certificates c ON c.thumbprint = cp.thumbprint AND c.name = @cert
        WHERE t.object_id = OBJECT_ID(N'dbo.tr_inattend_companies_epoch', N'TR')
          AND t.parent_id = OBJECT_ID(N'dbo.companies', N'U')
          AND t.is_disabled = 0
     )
    THROW 51000, 'Company inventory epoch certificate or trigger signature requires manual repair.', 1;
  RETURN;
END;
IF DATABASE_PRINCIPAL_ID(@signer) IS NOT NULL
  THROW 51000, 'Company inventory signer already exists without its certificate.', 1;
DECLARE @pw NVARCHAR(128) = CONVERT(NVARCHAR(128), CRYPT_GEN_RANDOM(32), 2) + N'!aZ9';
DECLARE @sql NVARCHAR(MAX) = N'CREATE CERTIFICATE inattend_inv_cert ENCRYPTION BY PASSWORD = N''' + @pw + N''' WITH SUBJECT = N''inAttend company inventory epoch trigger'', EXPIRY_DATE = ''2099-12-31'';';
EXEC(@sql);
CREATE USER inattend_inv_signer FROM CERTIFICATE inattend_inv_cert;
REVOKE CONNECT FROM inattend_inv_signer;
GRANT SELECT, UPDATE ON OBJECT::dbo.inattend_company_inventory_state TO inattend_inv_signer;
EXEC(N'CREATE OR ALTER TRIGGER dbo.tr_inattend_companies_epoch
ON dbo.companies
AFTER INSERT, UPDATE, DELETE
AS
BEGIN
  DECLARE @rc BIGINT = @@ROWCOUNT;
  SET NOCOUNT ON;
  IF @rc = 0 RETURN;
  DECLARE @ins BIGINT = (SELECT COUNT_BIG(*) FROM inserted);
  DECLARE @del BIGINT = (SELECT COUNT_BIG(*) FROM deleted);
  IF (@ins = 0 AND @del = 0) OR (@ins > 0 AND @ins <> @rc) OR (@del > 0 AND @del <> @rc)
    THROW 51000, ''Company inventory epoch trigger detected RLS-filtered visibility; aborting.'', 1;
  UPDATE dbo.inattend_company_inventory_state
     SET change_version = change_version + 1,
         company_count = company_count + (@ins - @del),
         updated_at = CONVERT(NVARCHAR(40), SYSUTCDATETIME(), 127) + N''Z''
   WHERE id = 1;
  IF @@ROWCOUNT <> 1
    THROW 51000, ''Company inventory epoch state row is missing.'', 1;
END;');
SET @sql = N'ADD SIGNATURE TO OBJECT::dbo.tr_inattend_companies_epoch BY CERTIFICATE inattend_inv_cert WITH PASSWORD = N''' + @pw + N''';'
  + N'ALTER CERTIFICATE inattend_inv_cert REMOVE PRIVATE KEY;';
EXEC(@sql);
GO
