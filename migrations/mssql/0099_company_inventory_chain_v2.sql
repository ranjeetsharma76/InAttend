-- Migration 0099: Versioned v2 company inventory attestation chain covering ALL audit fields
-- plus epoch certificate (inattend_inv_cert) continuity.
-- Additive only (does NOT modify applied 0097 or 0098). Protected by DENY ... TO public.
SET QUOTED_IDENTIFIER ON;
SET ANSI_NULLS ON;
GO
IF OBJECT_ID(N'dbo.inattend_company_inventory_chain_v2', N'U') IS NULL
BEGIN
  CREATE TABLE dbo.inattend_company_inventory_chain_v2 (
    attestation_id NVARCHAR(64) NOT NULL PRIMARY KEY REFERENCES dbo.inattend_company_inventory_attestations(id),
    format_version INT NOT NULL CHECK (format_version = 2),
    sequence_no BIGINT NOT NULL UNIQUE CHECK (sequence_no >= 1),
    change_version_at BIGINT NOT NULL CHECK (change_version_at >= 0),
    inv_cert_thumbprint VARBINARY(32) NOT NULL,
    previous_entry_hash NVARCHAR(64) NULL,
    entry_hash NVARCHAR(64) NOT NULL
  );
END;
GO
IF OBJECT_ID(N'dbo.tr_inattend_cic2_append_only', N'TR') IS NULL
EXEC(N'CREATE TRIGGER dbo.tr_inattend_cic2_append_only
ON dbo.inattend_company_inventory_chain_v2
AFTER UPDATE, DELETE
AS
BEGIN
  SET NOCOUNT ON;
  THROW 51000, ''Company inventory v2 attestation chain is append-only.'', 1;
END;');
GO
DENY SELECT, INSERT, UPDATE, DELETE ON dbo.inattend_company_inventory_chain_v2 TO public;
GO
