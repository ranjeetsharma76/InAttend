-- Additive guard migration; 0068 remains reserved for same-date replacement.
CREATE TRIGGER inattend_roster_identity ON shift_rosters AFTER INSERT AS
BEGIN
 SET NOCOUNT ON;
 INSERT INTO roster_identities(id,company_id,employee_id,created_at) SELECT id,company_id,employee_id,created_at FROM inserted;
END;
GO
CREATE TRIGGER inattend_roster_immutable ON shift_rosters AFTER UPDATE,DELETE AS
BEGIN
 SET NOCOUNT ON;
 IF EXISTS(SELECT 1 FROM deleted d LEFT JOIN inserted i ON i.id=d.id WHERE d.status='Cancelled' OR (i.id IS NOT NULL AND (i.company_id<>d.company_id OR i.employee_id<>d.employee_id))) THROW 51000,'Cancelled rosters and roster identity owners are immutable',1;
END;
GO
CREATE TRIGGER inattend_roster_identity_immutable ON roster_identities AFTER UPDATE,DELETE AS BEGIN SET NOCOUNT ON; IF EXISTS(SELECT 1 FROM deleted) THROW 51000,'Roster identities are immutable',1; END;
GO
CREATE TRIGGER inattend_roster_revision_immutable ON shift_roster_revisions AFTER UPDATE,DELETE AS BEGIN SET NOCOUNT ON; IF EXISTS(SELECT 1 FROM deleted) THROW 51000,'Roster revisions are immutable',1; END;
GO
CREATE TRIGGER inattend_sealed_snapshot_immutable ON payroll_sealed_snapshots AFTER UPDATE,DELETE AS BEGIN SET NOCOUNT ON; IF EXISTS(SELECT 1 FROM deleted) THROW 51000,'Sealed snapshots are immutable',1; END;
GO
CREATE TRIGGER inattend_roster_sealed ON shift_rosters AFTER INSERT,UPDATE,DELETE AS
BEGIN
 SET NOCOUNT ON;
 IF EXISTS(SELECT 1 FROM (SELECT company_id,shift_date FROM inserted UNION ALL SELECT company_id,shift_date FROM deleted) x JOIN payroll_period_drafts d ON d.company_id=x.company_id AND d.period=LEFT(x.shift_date,7) JOIN payroll_reconciliation p ON p.company_id=d.company_id AND p.draft_id=d.id AND p.state='Sealed') THROW 51000,'Sealed period source is locked',1;
END;
GO
CREATE FUNCTION inattend_sealed_time_match(@company varchar(64),@employee varchar(64),@instant varchar(40)) RETURNS bit AS
BEGIN
 DECLARE @t datetimeoffset(3)=TRY_CONVERT(datetimeoffset(3),@instant,127), @shiftCount int, @candidateCount int, @hit int, @utcDate date;
 IF @t IS NULL RETURN 1;
 SET @utcDate=CONVERT(date,SWITCHOFFSET(@t,'+00:00'));
 SELECT @shiftCount=COUNT(*) FROM active_shift_rosters r WHERE r.company_id=@company AND r.employee_id=@employee AND r.capture_start<=@instant AND r.capture_end>@instant;
 IF @shiftCount>0 BEGIN
  IF EXISTS(SELECT 1 FROM active_shift_rosters r JOIN payroll_period_drafts d ON d.company_id=r.company_id AND d.period=LEFT(r.shift_date,7) JOIN payroll_reconciliation p ON p.company_id=d.company_id AND p.draft_id=d.id AND p.state='Sealed' WHERE r.company_id=@company AND r.employee_id=@employee AND r.capture_start<=@instant AND r.capture_end>@instant) RETURN 1;
  RETURN 0;
 END;
 ;WITH zone_dates AS (
  SELECT a.effective_from,a.effective_to,z.effective_from AS zone_from,z.site_id,CONVERT(date,@t AT TIME ZONE tz.name) AS local_day
  FROM employee_assignments a JOIN sites s ON s.id=a.site_id AND s.company_id=a.company_id
  LEFT JOIN site_time_zones z ON z.site_id=s.id AND z.company_id=s.company_id
  CROSS APPLY (SELECT CASE COALESCE(z.time_zone,s.time_zone) WHEN 'Asia/Kolkata' THEN 'India Standard Time' WHEN 'Asia/Calcutta' THEN 'India Standard Time' WHEN 'UTC' THEN 'UTC' WHEN 'Etc/UTC' THEN 'UTC' WHEN 'America/New_York' THEN 'Eastern Standard Time' WHEN 'America/Chicago' THEN 'Central Standard Time' WHEN 'America/Denver' THEN 'Mountain Standard Time' WHEN 'America/Los_Angeles' THEN 'Pacific Standard Time' WHEN 'Europe/London' THEN 'GMT Standard Time' ELSE COALESCE(z.time_zone,s.time_zone) END AS zone_name) mapped
  JOIN sys.time_zone_info tz ON tz.name=mapped.zone_name
  WHERE a.company_id=@company AND a.employee_id=@employee
 ), candidates AS (
  SELECT local_day FROM zone_dates x WHERE x.effective_from<=CONVERT(varchar(10),x.local_day,23) AND (x.effective_to IS NULL OR x.effective_to>=CONVERT(varchar(10),x.local_day,23)) AND (x.zone_from IS NULL OR (x.zone_from<=CONVERT(varchar(10),x.local_day,23) AND NOT EXISTS(SELECT 1 FROM site_time_zones later WHERE later.company_id=@company AND later.site_id=x.site_id AND later.effective_from>x.zone_from AND later.effective_from<=CONVERT(varchar(10),x.local_day,23))))
 ) SELECT @candidateCount=COUNT(*),@hit=MAX(CASE WHEN d.id IS NOT NULL THEN 1 ELSE 0 END) FROM candidates c LEFT JOIN (SELECT d.id,d.period FROM payroll_period_drafts d JOIN payroll_reconciliation p ON p.company_id=d.company_id AND p.draft_id=d.id AND p.state='Sealed' WHERE d.company_id=@company) d ON d.period=CONVERT(varchar(7),c.local_day,126);
 IF @candidateCount=1 RETURN CONVERT(bit,COALESCE(@hit,0));
 IF EXISTS(SELECT 1 FROM payroll_period_drafts d JOIN payroll_reconciliation p ON p.company_id=d.company_id AND p.draft_id=d.id AND p.state='Sealed' WHERE d.company_id=@company AND TRY_CONVERT(date,d.period+'-01')<=DATEADD(day,2,@utcDate) AND DATEADD(month,1,TRY_CONVERT(date,d.period+'-01'))>DATEADD(day,-2,@utcDate)) RETURN 1;
 RETURN 0;
END;
GO
CREATE TRIGGER inattend_punch_sealed ON punches AFTER INSERT,UPDATE,DELETE AS
BEGIN
 SET NOCOUNT ON;
 IF EXISTS(SELECT 1 FROM (SELECT company_id,employee_id,occurred_at FROM inserted UNION ALL SELECT company_id,employee_id,occurred_at FROM deleted) x WHERE dbo.inattend_sealed_time_match(x.company_id,x.employee_id,x.occurred_at)=1) THROW 51000,'Sealed period source is locked',1;
END;
GO
CREATE TRIGGER inattend_regularization_sealed ON regularization_requests AFTER INSERT,UPDATE,DELETE AS
BEGIN
 SET NOCOUNT ON;
 IF EXISTS(SELECT 1 FROM (SELECT company_id,employee_id,occurred_at FROM inserted UNION ALL SELECT company_id,employee_id,occurred_at FROM deleted) x WHERE dbo.inattend_sealed_time_match(x.company_id,x.employee_id,x.occurred_at)=1) THROW 51000,'Sealed period source is locked',1;
END;
