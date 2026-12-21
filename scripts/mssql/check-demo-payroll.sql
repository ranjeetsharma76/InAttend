-- Read-only November 2026 P8 fixture reconciliation.
SET NOCOUNT ON;
IF DB_NAME()<>N'InAttend' THROW 51000,'Expected InAttend.',1;
DECLARE @seal nvarchar(max),@company nvarchar(64);
SELECT TOP(1) @seal=s.payload,@company=s.company_id
FROM dbo.payroll_sealed_snapshots s
JOIN dbo.payroll_period_drafts d ON d.id=s.draft_id AND d.company_id=s.company_id
JOIN dbo.companies c ON c.id=s.company_id
WHERE d.period='2026-11' AND c.name='InAttend Demo'
ORDER BY s.version DESC;
DECLARE @rows TABLE(employee nvarchar(64) PRIMARY KEY, site nvarchar(120), gross decimal(18,2),
 deductions decimal(18,2), net decimal(18,2), pt decimal(18,2));
INSERT @rows
SELECT p.employee_id,JSON_VALUE(p.bank_snapshot_json,'$.siteName'),
 p.total_earnings,p.total_deductions,p.net_pay,x.pt
FROM dbo.payslips p
JOIN dbo.payroll_runs r ON p.payroll_run_id=r.id AND p.company_id=r.company_id
JOIN OPENJSON(@seal,'$.calculation.records') WITH
 (employeeId nvarchar(64),adjustedPayableDays decimal(9,2),shiftCount int) s ON s.employeeId=p.employee_id
CROSS APPLY (SELECT SUM(amount) total,SUM(CASE WHEN code='PT' THEN amount ELSE 0 END) pt
 FROM OPENJSON(p.deductions_json) WITH(code nvarchar(64),amount decimal(18,2))) x
WHERE p.company_id=@company AND r.period='2026-11' AND r.status='Published' AND p.status='Published'
 AND p.payable_days=s.adjustedPayableDays AND p.payable_days=30 AND s.shiftCount=21
 AND p.currency='INR' AND p.total_deductions=x.total AND p.total_earnings-p.total_deductions=p.net_pay;
IF (SELECT COUNT(*) FROM @rows)<>6 OR (SELECT COUNT(*) FROM OPENJSON(@seal,'$.calculation.records'))<>6
 OR (SELECT COUNT(*) FROM dbo.payslips WHERE company_id=@company AND period='2026-11')<>6
 OR EXISTS(SELECT * FROM (VALUES (N'Main site',3,122770,5203,117567,400),
 (N'Maharashtra Demo',3,122770,5403,117367,600)) expected(site,staff,gross,deductions,net,pt)
 EXCEPT SELECT site,COUNT(*),SUM(gross),SUM(deductions),SUM(net),SUM(pt) FROM @rows GROUP BY site)
 THROW 51000,'November demo register differs from sealed attendance or expected site totals.',1;
SELECT site,COUNT(*) staff,SUM(gross) gross,SUM(deductions) deductions,SUM(net) net,SUM(pt) pt
FROM @rows GROUP BY site;
