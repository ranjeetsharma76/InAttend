-- Additive protected-source guards. Existing migrations remain unchanged.
CREATE FUNCTION inattend_period_overlap(@company varchar(64),@from varchar(10),@to varchar(10)) RETURNS bit AS
BEGIN
 IF EXISTS(SELECT 1 FROM payroll_period_drafts d JOIN payroll_reconciliation p ON p.company_id=d.company_id AND p.draft_id=d.id AND p.state='Sealed' WHERE d.company_id=@company AND d.period+'-01'<=@to AND DATEADD(month,1,TRY_CONVERT(date,d.period+'-01'))>TRY_CONVERT(date,@from)) RETURN 1;
 RETURN 0;
END;
GO
CREATE TRIGGER inattend_leave_source_guard ON leave_requests AFTER INSERT,UPDATE,DELETE AS
BEGIN SET NOCOUNT ON; IF EXISTS(SELECT 1 FROM (SELECT company_id,start_date,end_date FROM inserted UNION ALL SELECT company_id,start_date,end_date FROM deleted) x WHERE dbo.inattend_period_overlap(x.company_id,x.start_date,x.end_date)=1) THROW 51000,'Sealed period source is locked',1; END;
GO
CREATE TRIGGER inattend_absence_source_guard ON payroll_confirmed_absences AFTER INSERT,UPDATE,DELETE AS
BEGIN SET NOCOUNT ON; IF EXISTS(SELECT 1 FROM (SELECT company_id,absence_date FROM inserted UNION ALL SELECT company_id,absence_date FROM deleted) x WHERE dbo.inattend_period_overlap(x.company_id,x.absence_date,x.absence_date)=1) THROW 51000,'Sealed period source is locked',1; END;
GO
CREATE TRIGGER inattend_holiday_source_guard ON leave_holidays AFTER INSERT,UPDATE,DELETE AS
BEGIN SET NOCOUNT ON; IF EXISTS(SELECT 1 FROM (SELECT company_id,holiday_date FROM inserted UNION ALL SELECT company_id,holiday_date FROM deleted) x WHERE dbo.inattend_period_overlap(x.company_id,x.holiday_date,x.holiday_date)=1) THROW 51000,'Sealed period source is locked',1; END;
GO
CREATE TRIGGER inattend_optional_source_guard ON optional_holidays AFTER INSERT,UPDATE,DELETE AS
BEGIN SET NOCOUNT ON; IF EXISTS(SELECT 1 FROM (SELECT company_id,holiday_date FROM inserted UNION ALL SELECT company_id,holiday_date FROM deleted) x WHERE dbo.inattend_period_overlap(x.company_id,x.holiday_date,x.holiday_date)=1) THROW 51000,'Sealed period source is locked',1; END;
GO
CREATE TRIGGER inattend_holiday_request_guard ON holiday_requests AFTER INSERT,UPDATE,DELETE AS
BEGIN SET NOCOUNT ON; IF EXISTS(SELECT 1 FROM (SELECT company_id,holiday_id FROM inserted UNION ALL SELECT company_id,holiday_id FROM deleted) x JOIN optional_holidays h ON h.id=x.holiday_id AND h.company_id=x.company_id WHERE dbo.inattend_period_overlap(x.company_id,h.holiday_date,h.holiday_date)=1) THROW 51000,'Sealed period source is locked',1; END;
GO
CREATE TRIGGER inattend_overtime_source_guard ON overtime_requests AFTER INSERT,UPDATE,DELETE AS
BEGIN SET NOCOUNT ON; IF EXISTS(SELECT 1 FROM (SELECT company_id,roster_id FROM inserted UNION ALL SELECT company_id,roster_id FROM deleted) x JOIN shift_rosters r ON r.id=x.roster_id AND r.company_id=x.company_id WHERE dbo.inattend_period_overlap(x.company_id,r.shift_date,r.shift_date)=1) THROW 51000,'Sealed period source is locked',1; END;
GO
CREATE TRIGGER inattend_calculation_immutable ON payroll_calculation_versions AFTER UPDATE,DELETE AS BEGIN SET NOCOUNT ON; IF EXISTS(SELECT 1 FROM deleted) THROW 51000,'Calculation versions are immutable',1; END;
GO
CREATE TRIGGER inattend_leave_ledger_immutable ON leave_ledger AFTER UPDATE,DELETE AS BEGIN SET NOCOUNT ON; IF EXISTS(SELECT 1 FROM deleted) THROW 51000,'Leave ledger entries are immutable',1; END;
GO
CREATE TRIGGER inattend_evidence_immutable ON payroll_evidence_snapshots AFTER UPDATE,DELETE AS BEGIN SET NOCOUNT ON; IF EXISTS(SELECT 1 FROM deleted x JOIN payroll_sealed_snapshots s ON s.company_id=x.company_id AND s.evidence_snapshot_id=x.id) THROW 51000,'Sealed snapshots are immutable',1; END;
GO
CREATE TRIGGER inattend_arrears_guard ON payroll_arrears AFTER INSERT,UPDATE,DELETE AS
BEGIN
 SET NOCOUNT ON;
 IF EXISTS(SELECT 1 FROM deleted WHERE status IN ('Approved','Rejected')) THROW 51000,'Decided arrears are immutable',1;
 IF EXISTS(SELECT 1 FROM (SELECT company_id,target_draft_id FROM inserted UNION ALL SELECT company_id,target_draft_id FROM deleted) x JOIN payroll_reconciliation r ON r.company_id=x.company_id AND r.draft_id=x.target_draft_id AND r.state='Sealed') THROW 51000,'Sealed period source is locked',1;
END;
GO
CREATE TRIGGER inattend_arrears_void_insert ON payroll_arrears_voids AFTER INSERT AS
BEGIN SET NOCOUNT ON; IF EXISTS(SELECT 1 FROM inserted x JOIN payroll_arrears a ON a.id=x.arrears_id AND a.company_id=x.company_id JOIN payroll_reconciliation r ON r.company_id=a.company_id AND r.draft_id=a.target_draft_id AND r.state='Sealed') THROW 51000,'Sealed period source is locked',1; END;
GO
CREATE TRIGGER inattend_arrears_void_immutable ON payroll_arrears_voids AFTER UPDATE,DELETE AS BEGIN SET NOCOUNT ON; IF EXISTS(SELECT 1 FROM deleted) THROW 51000,'Arrears voids are immutable',1; END;
