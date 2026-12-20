-- Disposable SQL Server mechanism probe; all objects and fixture data roll back.
-- This does not establish a trusted production identity or enable application RLS.
USE tempdb;
SET XACT_ABORT OFF;
BEGIN TRANSACTION;
CREATE USER inattend_rls_probe_user WITHOUT LOGIN;
CREATE TABLE dbo.inattend_rls_probe (company_id nvarchar(36) NOT NULL, payload nvarchar(20) NOT NULL);
CREATE TABLE dbo.inattend_rls_probe_grants (db_principal sysname NOT NULL, company_id nvarchar(36) NOT NULL, PRIMARY KEY(db_principal,company_id));
INSERT dbo.inattend_rls_probe VALUES ('11111111-1111-4111-8111-111111111111','company-a'),('22222222-2222-4222-8222-222222222222','company-b');
INSERT dbo.inattend_rls_probe_grants VALUES ('inattend_rls_probe_user','11111111-1111-4111-8111-111111111111');
EXEC('CREATE FUNCTION dbo.inattend_rls_probe_predicate(@company_id nvarchar(36)) RETURNS TABLE WITH SCHEMABINDING AS RETURN SELECT 1 AS allowed FROM dbo.inattend_rls_probe_grants g WHERE g.db_principal=USER_NAME() AND g.company_id=@company_id AND @company_id = CONVERT(nvarchar(36), SESSION_CONTEXT(N''inattend.company_id''))');
EXEC('CREATE SECURITY POLICY dbo.inattend_rls_probe_policy ADD FILTER PREDICATE dbo.inattend_rls_probe_predicate(company_id) ON dbo.inattend_rls_probe, ADD BLOCK PREDICATE dbo.inattend_rls_probe_predicate(company_id) ON dbo.inattend_rls_probe AFTER INSERT WITH (STATE=ON)');
GRANT SELECT, INSERT ON dbo.inattend_rls_probe TO inattend_rls_probe_user;
EXECUTE AS USER='inattend_rls_probe_user';
DECLARE @before int=(SELECT COUNT(*) FROM dbo.inattend_rls_probe);
EXEC sys.sp_set_session_context @key=N'inattend.company_id', @value=N'22222222-2222-4222-8222-222222222222';
DECLARE @spoof_visible int=(SELECT COUNT(*) FROM dbo.inattend_rls_probe), @spoof_rejected int=0, @grant_write_rejected int=0;
BEGIN TRY INSERT dbo.inattend_rls_probe VALUES ('22222222-2222-4222-8222-222222222222','spoof'); END TRY BEGIN CATCH SET @spoof_rejected=1; END CATCH;
BEGIN TRY INSERT dbo.inattend_rls_probe_grants VALUES ('inattend_rls_probe_user','22222222-2222-4222-8222-222222222222'); END TRY BEGIN CATCH SET @grant_write_rejected=1; END CATCH;
EXEC sys.sp_set_session_context @key=N'inattend.company_id', @value=N'11111111-1111-4111-8111-111111111111', @read_only=1;
DECLARE @visible int=(SELECT COUNT(*) FROM dbo.inattend_rls_probe), @rejected int=0, @scope_change_rejected int=0;
BEGIN TRY INSERT dbo.inattend_rls_probe VALUES ('22222222-2222-4222-8222-222222222222','blocked'); END TRY BEGIN CATCH SET @rejected=1; END CATCH;
BEGIN TRY EXEC sys.sp_set_session_context @key=N'inattend.company_id', @value=N'22222222-2222-4222-8222-222222222222'; END TRY BEGIN CATCH SET @scope_change_rejected=1; END CATCH;
DECLARE @after int=(SELECT COUNT(*) FROM dbo.inattend_rls_probe);
REVERT;
IF @before<>0 OR @spoof_visible<>0 OR @spoof_rejected<>1 OR @grant_write_rejected<>1 OR @visible<>1 OR @rejected<>1 OR @scope_change_rejected<>1 OR @after<>1 BEGIN ROLLBACK; THROW 51000, 'RLS probe failed', 1; END;
ROLLBACK;
SELECT 'PASS: database-principal grants reject spoofed company, cross-company writes and scope changes' AS result;
