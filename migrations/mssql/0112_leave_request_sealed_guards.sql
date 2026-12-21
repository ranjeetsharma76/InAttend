-- Additive source guards. Existing history is preserved; 0068 remains deferred.
CREATE TRIGGER dbo.inattend_comp_off_sealed_guard ON dbo.comp_off_requests AFTER INSERT, UPDATE, DELETE AS
BEGIN
 SET NOCOUNT ON;
 IF EXISTS (SELECT 1 FROM (SELECT company_id,work_date FROM inserted UNION ALL SELECT company_id,work_date FROM deleted) x
  WHERE x.work_date IS NULL OR DATALENGTH(CONVERT(nvarchar(max),x.work_date))<>20 OR TRY_CONVERT(date,x.work_date,23) IS NULL
     OR CONVERT(varchar(10),TRY_CONVERT(date,x.work_date,23),23)<>x.work_date
     OR dbo.inattend_period_overlap(x.company_id,x.work_date,x.work_date)=1)
  THROW 51000,'Sealed period source is locked or request date is invalid',1;
END;
GO
CREATE TRIGGER dbo.inattend_encashment_sealed_guard ON dbo.leave_encashment_requests AFTER INSERT, UPDATE, DELETE AS
BEGIN
 SET NOCOUNT ON;
 IF EXISTS (SELECT 1 FROM (SELECT company_id,period FROM inserted UNION ALL SELECT company_id,period FROM deleted) x
  WHERE x.period IS NULL OR DATALENGTH(CONVERT(nvarchar(max),x.period))<>14 OR TRY_CONVERT(date,x.period+'-01',23) IS NULL
     OR LEFT(CONVERT(varchar(10),TRY_CONVERT(date,x.period+'-01',23),23),7)<>x.period
     OR dbo.inattend_period_overlap(x.company_id,x.period+'-01',x.period+'-01')=1)
  THROW 51000,'Sealed period source is locked or request period is invalid',1;
END;
