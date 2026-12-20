-- Migration 0087: Performance index on employments and sealed-punch trigger short-circuit (SQL Server).
-- Does not alter migration 0069; preserves full sealed-period protection when any period is Sealed.
SET QUOTED_IDENTIFIER ON;
SET ANSI_NULLS ON;
GO
IF NOT EXISTS (
  SELECT 1 FROM sys.indexes
  WHERE name = N'idx_employments_company_emp_dates'
    AND object_id = OBJECT_ID(N'dbo.employments')
)
BEGIN
  CREATE INDEX idx_employments_company_emp_dates
    ON dbo.employments (company_id, employee_id, start_date, end_date);
END;
GO
IF OBJECT_ID(N'dbo.inattend_punch_sealed', N'TR') IS NOT NULL
BEGIN
  EXEC(N'ALTER TRIGGER dbo.inattend_punch_sealed ON dbo.punches AFTER INSERT,UPDATE,DELETE AS
  BEGIN
    SET NOCOUNT ON;
    IF NOT EXISTS (SELECT 1 FROM dbo.payroll_reconciliation WHERE state = ''Sealed'') RETURN;
    IF EXISTS (
      SELECT 1
      FROM (
        SELECT company_id, employee_id, occurred_at FROM inserted
        UNION ALL
        SELECT company_id, employee_id, occurred_at FROM deleted
      ) x
      WHERE dbo.inattend_sealed_time_match(x.company_id, x.employee_id, x.occurred_at) = 1
    )
    THROW 51000, ''Sealed period source is locked'', 1;
  END;');
END;
GO
