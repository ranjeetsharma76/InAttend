-- Read-only scheduler discovery. Grant SELECT only to the dedicated bootstrap user.
CREATE FUNCTION dbo.inattend_sftp_tenant_members(@tenant NVARCHAR(64), @connection NVARCHAR(64))
RETURNS TABLE WITH SCHEMABINDING AS RETURN
 SELECT m.company_id FROM dbo.inattend_company_tenants AS m
 JOIN dbo.inattend_tenants AS t ON t.id=m.tenant_id
 WHERE m.tenant_id=@tenant AND t.status='Active' AND EXISTS (
  SELECT 1 FROM dbo.integration_connections AS c WHERE c.id=@connection AND c.tenant_id=@tenant
   AND c.company_id IS NULL AND c.is_enabled=1 AND c.transport='SFTP' AND c.direction IN ('INBOUND','BIDIRECTIONAL')
 );
GO
REVOKE SELECT ON dbo.inattend_sftp_tenant_members FROM public;
GO
