-- Migration 0097: Append-only company inventory & counter reconciliation attestation log.
-- Protected by DENY ... TO public (same model as 0071/0073/0080).
-- Does NOT weaken any existing DENY, grant runtime permissions, or activate RLS.
SET QUOTED_IDENTIFIER ON;
SET ANSI_NULLS ON;
GO
IF OBJECT_ID(N'dbo.inattend_company_inventory_attestations', N'U') IS NULL
BEGIN
  CREATE TABLE dbo.inattend_company_inventory_attestations (
    id NVARCHAR(64) NOT NULL PRIMARY KEY,
    company_count BIGINT NOT NULL CHECK (company_count >= 0),
    counter_before BIGINT NOT NULL CHECK (counter_before >= 0),
    counter_after BIGINT NOT NULL CHECK (counter_after >= 0),
    inventory_hash NVARCHAR(64) NOT NULL,
    actor_name NVARCHAR(260) NOT NULL,
    reason NVARCHAR(500) NOT NULL,
    trigger_cert_thumbprint VARBINARY(32) NOT NULL,
    reconciled_at NVARCHAR(40) NOT NULL,
    previous_attestation_id NVARCHAR(64) NULL
  );
END;
GO
IF OBJECT_ID(N'dbo.tr_inattend_cia_append_only', N'TR') IS NULL
EXEC(N'CREATE TRIGGER dbo.tr_inattend_cia_append_only
ON dbo.inattend_company_inventory_attestations
AFTER UPDATE, DELETE
AS
BEGIN
  SET NOCOUNT ON;
  THROW 51000, ''Company inventory attestations are append-only.'', 1;
END;');
GO
DENY SELECT, INSERT, UPDATE, DELETE ON dbo.inattend_company_inventory_attestations TO public;
GO
