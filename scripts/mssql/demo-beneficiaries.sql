-- Only the six original InAttend Demo employees. Call with sqlcmd -b and an explicit Target.
SET NOCOUNT ON;
SET XACT_ABORT ON;
SET QUOTED_IDENTIFIER ON;
SET ANSI_NULLS ON;
SET TRANSACTION ISOLATION LEVEL SERIALIZABLE;
IF DB_NAME() <> N'$(Target)' OR NOT (DB_NAME() = N'InAttend' OR
  (LEFT(DB_NAME(),17)=N'InAttend_Restore_' AND LEN(DB_NAME())=49 AND RIGHT(DB_NAME(),32) NOT LIKE '%[^0-9a-f]%'))
  THROW 51000,'Unexpected target database.',1;
BEGIN TRANSACTION;
DECLARE @company nvarchar(64), @run nvarchar(64), @now nvarchar(40)=CONVERT(nvarchar(30),SYSUTCDATETIME(),126)+'Z';
SELECT @company=id FROM dbo.companies WHERE name=N'InAttend Demo' AND currency='INR';
IF @@ROWCOUNT<>1 THROW 51000,'Expected one InAttend Demo company.',1;
SELECT @run=id FROM dbo.payroll_runs WITH (UPDLOCK)
WHERE company_id=@company AND period='2026-12' AND status='Draft' AND employee_count=6 AND total_net_pay=234709;
IF @@ROWCOUNT<>1 OR NOT EXISTS(SELECT 1 FROM dbo.payroll_runs WHERE company_id=@company
  AND period='2026-11' AND status='Published' AND employee_count=6 AND total_net_pay=234934)
  THROW 51000,'Expected the P8 November and December payroll fixture.',1;

DECLARE @people TABLE(employee_id nvarchar(64) PRIMARY KEY, code nvarchar(16) UNIQUE,
  structure_id nvarchar(64) UNIQUE, slip_id nvarchar(64) UNIQUE, account nvarchar(32),
  uan nvarchar(16), esi nvarchar(16), needs_update bit);
INSERT @people
SELECT e.id,e.employee_number,s.id,p.id,
  N'DEMO00000'+RIGHT(e.employee_number,3),N'000000023'+RIGHT(e.employee_number,3),
  CASE WHEN e.employee_number IN ('P8-005','P8-006') THEN N'0000023'+RIGHT(e.employee_number,3) END,0
FROM (VALUES ('P8-001','Mira Demo'),('P8-002','Kiran Demo'),('P8-003','Asha Demo'),
             ('P8-004','Dev Demo'),('P8-005','Neha Demo'),('P8-006','Ravi Demo')) f(code,person)
JOIN dbo.employees e ON e.company_id=@company AND e.employee_number=f.code AND e.display_name=f.person
JOIN dbo.employee_salary_structures s WITH (UPDLOCK) ON s.company_id=@company AND s.employee_id=e.id AND s.status='Active'
JOIN dbo.payslips p WITH (UPDLOCK) ON p.company_id=@company AND p.employee_id=e.id AND p.salary_structure_id=s.id
WHERE p.payroll_run_id=@run AND p.period='2026-12' AND p.status='Draft'
  AND JSON_VALUE(p.bank_snapshot_json,'$.employeeNumber')=f.code
  AND (CASE WHEN EXISTS(SELECT 1 FROM OPENJSON(p.deductions_json) d
    WHERE JSON_VALUE(d.value,'$.code')='ESI_EE' AND TRY_CONVERT(decimal(18,2),JSON_VALUE(d.value,'$.amount'))>0)
    THEN 1 ELSE 0 END)=CASE WHEN f.code IN ('P8-005','P8-006') THEN 1 ELSE 0 END;
IF @@ROWCOUNT<>6 OR (SELECT COUNT(*) FROM dbo.payslips WHERE company_id=@company AND payroll_run_id=@run)<>6
  THROW 51000,'Employee, structure, ESI or draft mismatch.',1;

DECLARE @bank nvarchar(80)=N'InAttend Demo Bank - TEST ONLY', @ifsc nvarchar(16)=N'DEMO0000023';
DECLARE @fields TABLE(employee_id nvarchar(64), existing nvarchar(240), expected nvarchar(240));
INSERT @fields
SELECT a.employee_id,ISNULL(v.existing,N''),ISNULL(v.expected,N'')
FROM @people a
JOIN dbo.employee_salary_structures s ON s.id=a.structure_id AND s.company_id=@company
JOIN dbo.payslips p ON p.id=a.slip_id AND p.company_id=@company
CROSS APPLY (VALUES (s.bank_name,@bank),(s.bank_account_no,a.account),(s.bank_ifsc,@ifsc),
   (s.uan_number,a.uan),(s.esi_number,a.esi),
   (JSON_VALUE(p.bank_snapshot_json,'$.bankName'),@bank),
   (JSON_VALUE(p.bank_snapshot_json,'$.bankAccountNo'),a.account),
   (JSON_VALUE(p.bank_snapshot_json,'$.bankIfsc'),@ifsc),
   (JSON_VALUE(p.bank_snapshot_json,'$.uanNumber'),a.uan),
   (JSON_VALUE(p.bank_snapshot_json,'$.esiNumber'),a.esi)) v(existing,expected);
IF EXISTS(SELECT 1 FROM @fields WHERE existing<>N'' AND existing<>expected)
  THROW 51000,'Conflicting beneficiary or statutory details. No changes made.',1;
UPDATE a SET needs_update=1 FROM @people a WHERE EXISTS
 (SELECT 1 FROM @fields f WHERE f.employee_id=a.employee_id AND f.existing<>f.expected);
DECLARE @n int=@@ROWCOUNT;

UPDATE s SET bank_name=@bank,bank_account_no=a.account,bank_ifsc=@ifsc,uan_number=a.uan,esi_number=a.esi
FROM dbo.employee_salary_structures s JOIN @people a ON a.structure_id=s.id AND a.needs_update=1
WHERE s.company_id=@company AND s.status='Active';
IF @@ROWCOUNT<>@n THROW 51000,'Unexpected salary record count.',1;
UPDATE p SET bank_snapshot_json=JSON_MODIFY(JSON_MODIFY(JSON_MODIFY(JSON_MODIFY(JSON_MODIFY(
  p.bank_snapshot_json,'$.bankName',@bank),'$.bankAccountNo',a.account),'$.bankIfsc',@ifsc),
  '$.uanNumber',a.uan),'$.esiNumber',COALESCE(a.esi,N'')), updated_at=@now
FROM dbo.payslips p JOIN @people a ON a.slip_id=p.id AND a.needs_update=1
WHERE p.company_id=@company AND p.payroll_run_id=@run AND p.status='Draft';
IF @@ROWCOUNT<>@n THROW 51000,'Unexpected draft record count.',1;
INSERT dbo.audit_events(id,company_id,actor_id,action,target_id,occurred_at)
SELECT NEWID(),@company,LEFT(N'sql:'+ORIGINAL_LOGIN(),64),'demo.p23_beneficiary_seeded',employee_id,@now
FROM @people WHERE needs_update=1;
COMMIT;
SELECT DB_NAME() AS target,@n AS beneficiaries_updated;
