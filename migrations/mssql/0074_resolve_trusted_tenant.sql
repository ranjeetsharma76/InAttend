-- Staged resolver; access is granted explicitly to approved company principals.
CREATE FUNCTION dbo.inattend_resolved_tenant()
RETURNS TABLE WITH SCHEMABINDING AS RETURN
 SELECT m.tenant_id FROM dbo.inattend_company_principal_grants AS g
 JOIN dbo.inattend_company_tenants AS m ON m.company_id=g.company_id
 JOIN dbo.inattend_tenants AS t ON t.id=m.tenant_id
 WHERE g.principal_name=USER_NAME()
   AND g.company_id=CONVERT(NVARCHAR(64),SESSION_CONTEXT(N'inattend.company_id'))
   AND t.status='Active';
GO
