-- Additive non-RLS reader with server-side filters. No runtime grants are issued.
SET QUOTED_IDENTIFIER ON;
SET ANSI_NULLS ON;
GO
IF OBJECT_ID(N'dbo.inattend_list_company_integration_mappings_v2') IS NOT NULL OR CERT_ID(N'inattend_mapping_read_v2_cert') IS NOT NULL OR DATABASE_PRINCIPAL_ID(N'inattend_mapping_read_v2_signer') IS NOT NULL
 THROW 51000,'Filtered mapping read objects already exist; inspect before migration.',1;
DECLARE @pw NVARCHAR(128)=CONVERT(NVARCHAR(128),CRYPT_GEN_RANDOM(32),2)+N'!aZ9';
DECLARE @sql NVARCHAR(MAX)=N'CREATE CERTIFICATE inattend_mapping_read_v2_cert ENCRYPTION BY PASSWORD=N'''+@pw+N''' WITH SUBJECT=N''inAttend filtered company mapping read'', EXPIRY_DATE=''2099-12-31'';';
EXEC(@sql);
CREATE USER inattend_mapping_read_v2_signer FROM CERTIFICATE inattend_mapping_read_v2_cert;
REVOKE CONNECT FROM inattend_mapping_read_v2_signer;
GRANT SELECT ON OBJECT::dbo.external_code_mappings TO inattend_mapping_read_v2_signer;
EXEC(N'CREATE PROCEDURE dbo.inattend_list_company_integration_mappings_v2
 @tenant NVARCHAR(64),@company NVARCHAR(64),@page INT,@page_size INT,@search NVARCHAR(128),@sort_by NVARCHAR(32),@sort_dir NVARCHAR(4),@source NVARCHAR(32),@category NVARCHAR(32)
 AS BEGIN SET NOCOUNT ON;
 IF @@TRANCOUNT=0 THROW 51000,''Mapping read requires an explicit transaction.'',1;
 IF @tenant IS NULL OR @company IS NULL OR @page IS NULL OR @page<1 OR @page>1000000 OR @page_size IS NULL OR @page_size<1 OR @page_size>100 OR @sort_by IS NULL OR @sort_by NOT IN (N''externalSource'',N''category'',N''externalCode'',N''updatedAt'') OR @sort_dir IS NULL OR @sort_dir NOT IN (N''asc'',N''desc'') THROW 51000,''Invalid mapping query.'',1;
 IF NOT EXISTS(SELECT 1 FROM dbo.inattend_company_scope_authorized(@company)) OR NOT EXISTS(SELECT 1 FROM dbo.inattend_tenant_scope_authorized(@tenant)) THROW 51000,''Verified company and tenant scope required.'',1;
 DECLARE @scope INT;
 SELECT @scope=1 FROM dbo.inattend_company_principal_grants WITH (UPDLOCK,HOLDLOCK) WHERE principal_name=USER_NAME() AND company_id=@company;
 IF @scope IS NULL THROW 51000,''Verified company and tenant scope required.'',1;
 SET @scope=NULL; SELECT @scope=1 FROM dbo.inattend_company_tenants WITH (UPDLOCK,HOLDLOCK) WHERE company_id=@company AND tenant_id=@tenant;
 IF @scope IS NULL THROW 51000,''Verified company and tenant scope required.'',1;
 SET @scope=NULL; SELECT @scope=1 FROM dbo.inattend_tenants WITH (UPDLOCK,HOLDLOCK) WHERE id=@tenant AND status=N''Active'';
 IF @scope IS NULL THROW 51000,''Verified company and tenant scope required.'',1;
 DECLARE @start BIGINT=(CONVERT(BIGINT,@page)-1)*@page_size;
 WITH filtered AS (
  SELECT m.id,m.tenant_id,m.company_id,m.external_source,m.category,m.external_code,m.internal_code,m.is_active,m.row_version,m.updated_by,m.updated_at,m.archived_at,
   ROW_NUMBER() OVER(ORDER BY
    CASE WHEN @sort_by=N''externalSource'' AND @sort_dir=N''asc'' THEN m.external_source END ASC,
    CASE WHEN @sort_by=N''externalSource'' AND @sort_dir=N''desc'' THEN m.external_source END DESC,
    CASE WHEN @sort_by=N''category'' AND @sort_dir=N''asc'' THEN m.category END ASC,
    CASE WHEN @sort_by=N''category'' AND @sort_dir=N''desc'' THEN m.category END DESC,
    CASE WHEN @sort_by=N''externalCode'' AND @sort_dir=N''asc'' THEN m.external_code END ASC,
    CASE WHEN @sort_by=N''externalCode'' AND @sort_dir=N''desc'' THEN m.external_code END DESC,
    CASE WHEN @sort_by=N''updatedAt'' AND @sort_dir=N''asc'' THEN m.updated_at END ASC,
    CASE WHEN @sort_by=N''updatedAt'' AND @sort_dir=N''desc'' THEN m.updated_at END DESC,m.id ASC) rn
  FROM dbo.external_code_mappings m WHERE m.tenant_id=@tenant AND (m.company_id IS NULL OR m.company_id=@company)
   AND (@source IS NULL OR @source=N'''' OR m.external_source=@source) AND (@category IS NULL OR @category=N'''' OR m.category=@category)
   AND (@search IS NULL OR @search=N'''' OR LOWER(m.external_code) LIKE N''%''+LOWER(@search)+N''%'' OR LOWER(m.internal_code) LIKE N''%''+LOWER(@search)+N''%'')
 ), totals AS (SELECT COUNT_BIG(*) total_count FROM filtered)
 SELECT f.id,f.tenant_id,f.company_id,f.external_source,f.category,f.external_code,f.internal_code,f.is_active,f.row_version,f.updated_by,f.updated_at,f.archived_at,t.total_count
 FROM totals t LEFT JOIN filtered f ON f.rn>@start AND f.rn<=@start+@page_size ORDER BY f.rn;
 END;');
REVOKE EXECUTE ON OBJECT::dbo.inattend_list_company_integration_mappings_v2 FROM public;
SET @sql=N'ADD SIGNATURE TO OBJECT::dbo.inattend_list_company_integration_mappings_v2 BY CERTIFICATE inattend_mapping_read_v2_cert WITH PASSWORD=N'''+@pw+N'''; ALTER CERTIFICATE inattend_mapping_read_v2_cert REMOVE PRIVATE KEY;';
EXEC(@sql);
GO
