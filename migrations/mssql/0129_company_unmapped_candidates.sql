-- Narrow company-scoped input for unmapped detection; no runtime grants.
SET QUOTED_IDENTIFIER ON;
SET ANSI_NULLS ON;
GO
IF OBJECT_ID(N'dbo.inattend_company_unmapped_candidates') IS NOT NULL OR CERT_ID(N'inattend_unmapped_cert') IS NOT NULL OR DATABASE_PRINCIPAL_ID(N'inattend_unmapped_signer') IS NOT NULL
 THROW 51000,'Unmapped candidate objects already exist; inspect before migration.',1;
DECLARE @pw NVARCHAR(128)=CONVERT(NVARCHAR(128),CRYPT_GEN_RANDOM(32),2)+N'!aZ9';
DECLARE @sql NVARCHAR(MAX)=N'CREATE CERTIFICATE inattend_unmapped_cert ENCRYPTION BY PASSWORD=N'''+@pw+N''' WITH SUBJECT=N''inAttend company unmapped candidates'', EXPIRY_DATE=''2099-12-31'';';
EXEC(@sql);
CREATE USER inattend_unmapped_signer FROM CERTIFICATE inattend_unmapped_cert;
REVOKE CONNECT FROM inattend_unmapped_signer;
GRANT SELECT ON OBJECT::dbo.integration_dlq TO inattend_unmapped_signer;
GRANT SELECT ON OBJECT::dbo.integration_sync_runs TO inattend_unmapped_signer;
GRANT SELECT ON OBJECT::dbo.employees TO inattend_unmapped_signer;
EXEC(N'CREATE PROCEDURE dbo.inattend_company_unmapped_candidates @tenant NVARCHAR(64),@company NVARCHAR(64) AS BEGIN SET NOCOUNT ON;
 IF @@TRANCOUNT=0 THROW 51000,''Candidate lookup requires an explicit transaction.'',1;
 IF @tenant IS NULL OR @company IS NULL OR NOT EXISTS(SELECT 1 FROM dbo.inattend_company_scope_authorized(@company)) OR NOT EXISTS(SELECT 1 FROM dbo.inattend_tenant_scope_authorized(@tenant)) THROW 51000,''Verified company and tenant scope required.'',1;
 DECLARE @scope INT;
 SELECT @scope=1 FROM dbo.inattend_company_principal_grants WITH (UPDLOCK,HOLDLOCK) WHERE principal_name=USER_NAME() AND company_id=@company;
 IF @scope IS NULL THROW 51000,''Verified company and tenant scope required.'',1;
 SET @scope=NULL; SELECT @scope=1 FROM dbo.inattend_company_tenants WITH (UPDLOCK,HOLDLOCK) WHERE company_id=@company AND tenant_id=@tenant;
 IF @scope IS NULL THROW 51000,''Verified company and tenant scope required.'',1;
 SET @scope=NULL; SELECT @scope=1 FROM dbo.inattend_tenants WITH (UPDLOCK,HOLDLOCK) WHERE id=@tenant AND status=N''Active'';
 IF @scope IS NULL THROW 51000,''Verified company and tenant scope required.'',1;
 WITH d AS (SELECT TOP (100) d.company_id,d.error_code,d.error_message,r.source_system FROM dbo.integration_dlq d JOIN dbo.integration_sync_runs r ON r.id=d.sync_run_id AND r.company_id=d.company_id WHERE d.company_id=@company AND d.resolved=0 AND d.error_code LIKE N''UNMAPPED[_]%'' ORDER BY d.created_at DESC),
 e AS (SELECT DISTINCT TOP (100) company_id,cost_center_code,external_source FROM dbo.employees WHERE company_id=@company AND cost_center_code IS NOT NULL AND cost_center_code<>N'''')
 SELECT N''dlq'' kind,company_id,error_code,error_message,source_system,CAST(NULL AS NVARCHAR(128)) cost_center_code,CAST(NULL AS NVARCHAR(32)) external_source FROM d
 UNION ALL SELECT N''employee'',company_id,NULL,NULL,NULL,cost_center_code,external_source FROM e;
 END;');
REVOKE EXECUTE ON OBJECT::dbo.inattend_company_unmapped_candidates FROM public;
SET @sql=N'ADD SIGNATURE TO OBJECT::dbo.inattend_company_unmapped_candidates BY CERTIFICATE inattend_unmapped_cert WITH PASSWORD=N'''+@pw+N'''; ALTER CERTIFICATE inattend_unmapped_cert REMOVE PRIVATE KEY;';
EXEC(@sql);
GO
