-- Migration 0095: Covering index on dbo.punches for heatmap attendance reads (SQL Server).
-- Eliminates key lookups flagged at 86%/94% DMV impact during 15k/630k mixed read+write load tests.
SET QUOTED_IDENTIFIER ON;
SET ANSI_NULLS ON;
GO
IF NOT EXISTS (
  SELECT 1 FROM sys.indexes
  WHERE name = N'idx_punches_heatmap_cover'
    AND object_id = OBJECT_ID(N'dbo.punches')
)
BEGIN
  CREATE INDEX idx_punches_heatmap_cover
    ON dbo.punches (company_id, employee_id, occurred_at)
    INCLUDE (direction, source, work_mode, geofence_status);
END;
GO
