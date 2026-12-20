-- Migration 0100: Immutable checkpoint table for transitioning v1-only attestation history to v2.
-- Additive only (does NOT edit applied 0097, 0098, or 0099). Protected by DENY ... TO public.
SET QUOTED_IDENTIFIER ON;
SET ANSI_NULLS ON;
GO
IF OBJECT_ID(N'dbo.inattend_company_inventory_v2_checkpoints', N'U') IS NULL
BEGIN
  CREATE TABLE dbo.inattend_company_inventory_v2_checkpoints (
    id INT NOT NULL PRIMARY KEY CHECK (id = 1),
    v1_head_sequence_no BIGINT NOT NULL CHECK (v1_head_sequence_no >= 1),
    v1_head_attestation_id NVARCHAR(64) NOT NULL REFERENCES dbo.inattend_company_inventory_attestations(id),
    v1_head_entry_hash NVARCHAR(64) NOT NULL,
    v2_genesis_attestation_id NVARCHAR(64) NOT NULL REFERENCES dbo.inattend_company_inventory_attestations(id),
    v2_genesis_sequence_no BIGINT NOT NULL,
    recorded_at NVARCHAR(40) NOT NULL,
    CONSTRAINT ck_cic2cp_seq CHECK (v2_genesis_sequence_no = v1_head_sequence_no + 1)
  );
END;
GO
IF OBJECT_ID(N'dbo.tr_inattend_cic2cp_append_only', N'TR') IS NULL
EXEC(N'CREATE TRIGGER dbo.tr_inattend_cic2cp_append_only
ON dbo.inattend_company_inventory_v2_checkpoints
AFTER UPDATE, DELETE
AS
BEGIN
  SET NOCOUNT ON;
  THROW 51000, ''Company inventory v2 transition checkpoint is append-only.'', 1;
END;');
GO
DENY SELECT, INSERT, UPDATE, DELETE ON dbo.inattend_company_inventory_v2_checkpoints TO public;
GO
