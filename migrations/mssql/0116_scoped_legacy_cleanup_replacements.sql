-- Additive scoped replacements for legacy signed cleanup procedures.
-- The legacy procedures remain untouched and must stay ungranted to runtime identities.
SET QUOTED_IDENTIFIER ON;
SET ANSI_NULLS ON;
GO
IF CERT_ID(N'inattend_scoped_cleanup_cert') IS NOT NULL
   OR DATABASE_PRINCIPAL_ID(N'inattend_scoped_cleanup_signer') IS NOT NULL
   OR OBJECT_ID(N'dbo.inattend_scoped_revoke_device_credential') IS NOT NULL
  THROW 51000, 'Scoped legacy cleanup objects already exist; inspect before migration.', 1;

DECLARE @pw NVARCHAR(128) = CONVERT(NVARCHAR(128), CRYPT_GEN_RANDOM(32), 2) + N'!aZ9';
DECLARE @sql NVARCHAR(MAX) = N'CREATE CERTIFICATE inattend_scoped_cleanup_cert ENCRYPTION BY PASSWORD=N''' + @pw + N''' WITH SUBJECT=N''inAttend scoped legacy cleanup'', EXPIRY_DATE=''2099-12-31'';';
EXEC(@sql);
CREATE USER inattend_scoped_cleanup_signer FROM CERTIFICATE inattend_scoped_cleanup_cert;
REVOKE CONNECT FROM inattend_scoped_cleanup_signer;

GRANT SELECT, DELETE ON OBJECT::dbo.device_credentials TO inattend_scoped_cleanup_signer;
GRANT SELECT, DELETE ON OBJECT::dbo.user_mfa TO inattend_scoped_cleanup_signer;
GRANT SELECT, DELETE ON OBJECT::dbo.alert_deliveries TO inattend_scoped_cleanup_signer;
GRANT SELECT, DELETE ON OBJECT::dbo.alert_rules TO inattend_scoped_cleanup_signer;
GRANT SELECT, DELETE ON OBJECT::dbo.alert_channels TO inattend_scoped_cleanup_signer;
GRANT SELECT, DELETE ON OBJECT::dbo.asset_events TO inattend_scoped_cleanup_signer;
GRANT SELECT, DELETE ON OBJECT::dbo.leave_holidays TO inattend_scoped_cleanup_signer;
GRANT SELECT, DELETE ON OBJECT::dbo.company_assets TO inattend_scoped_cleanup_signer;
GRANT SELECT, DELETE ON OBJECT::dbo.leave_types TO inattend_scoped_cleanup_signer;
GRANT SELECT, DELETE ON OBJECT::dbo.import_mapping_profiles TO inattend_scoped_cleanup_signer;
GRANT SELECT, DELETE ON OBJECT::dbo.external_code_mappings TO inattend_scoped_cleanup_signer;
GRANT SELECT, DELETE ON OBJECT::dbo.integration_connections TO inattend_scoped_cleanup_signer;
GRANT SELECT, DELETE ON OBJECT::dbo.site_time_zones TO inattend_scoped_cleanup_signer;
GRANT SELECT, DELETE ON OBJECT::dbo.sites TO inattend_scoped_cleanup_signer;
GRANT SELECT, DELETE ON OBJECT::dbo.org_masters TO inattend_scoped_cleanup_signer;
GRANT SELECT, DELETE ON OBJECT::dbo.reporting_lines TO inattend_scoped_cleanup_signer;
GRANT SELECT, DELETE ON OBJECT::dbo.payroll_export_templates TO inattend_scoped_cleanup_signer;
GRANT SELECT, DELETE ON OBJECT::dbo.pt_state_slabs TO inattend_scoped_cleanup_signer;
GRANT SELECT, DELETE ON OBJECT::dbo.salary_components TO inattend_scoped_cleanup_signer;
GRANT SELECT, DELETE ON OBJECT::dbo.salary_templates TO inattend_scoped_cleanup_signer;
GRANT SELECT, DELETE ON OBJECT::dbo.company_ip_allowlist TO inattend_scoped_cleanup_signer;
GRANT SELECT, DELETE ON OBJECT::dbo.shift_masters TO inattend_scoped_cleanup_signer;
GRANT SELECT, DELETE ON OBJECT::dbo.company_announcements TO inattend_scoped_cleanup_signer;
GRANT SELECT ON OBJECT::dbo.inattend_company_tenants TO inattend_scoped_cleanup_signer;

EXEC(N'CREATE PROCEDURE dbo.inattend_scoped_revoke_device_credential @device_id NVARCHAR(64), @company_id NVARCHAR(64) AS BEGIN SET NOCOUNT ON; IF NOT EXISTS(SELECT 1 FROM dbo.inattend_company_scope_authorized(@company_id)) THROW 51000,''Verified company scope required.'',1; DELETE FROM dbo.device_credentials WHERE device_id=@device_id AND company_id=@company_id; SELECT @@ROWCOUNT AS deleted_count; END;');
EXEC(N'CREATE PROCEDURE dbo.inattend_scoped_delete_user_mfa @user_id NVARCHAR(64), @company_id NVARCHAR(64) AS BEGIN SET NOCOUNT ON; IF NOT EXISTS(SELECT 1 FROM dbo.inattend_company_scope_authorized(@company_id)) THROW 51000,''Verified company scope required.'',1; DELETE FROM dbo.user_mfa WHERE user_id=@user_id AND company_id=@company_id; SELECT @@ROWCOUNT AS deleted_count; END;');
EXEC(N'CREATE PROCEDURE dbo.inattend_scoped_delete_alert_deliveries @channel_id NVARCHAR(64), @company_id NVARCHAR(64) AS BEGIN SET NOCOUNT ON; IF NOT EXISTS(SELECT 1 FROM dbo.inattend_company_scope_authorized(@company_id)) THROW 51000,''Verified company scope required.'',1; DELETE FROM dbo.alert_deliveries WHERE channel_id=@channel_id AND company_id=@company_id; SELECT @@ROWCOUNT AS deleted_count; END;');
EXEC(N'CREATE PROCEDURE dbo.inattend_scoped_delete_alert_rules_by_channel @channel_id NVARCHAR(64), @company_id NVARCHAR(64) AS BEGIN SET NOCOUNT ON; IF NOT EXISTS(SELECT 1 FROM dbo.inattend_company_scope_authorized(@company_id)) THROW 51000,''Verified company scope required.'',1; DELETE FROM dbo.alert_rules WHERE channel_id=@channel_id AND company_id=@company_id; SELECT @@ROWCOUNT AS deleted_count; END;');
EXEC(N'CREATE PROCEDURE dbo.inattend_scoped_delete_alert_rule @id NVARCHAR(64), @company_id NVARCHAR(64) AS BEGIN SET NOCOUNT ON; IF NOT EXISTS(SELECT 1 FROM dbo.inattend_company_scope_authorized(@company_id)) THROW 51000,''Verified company scope required.'',1; DELETE FROM dbo.alert_rules WHERE id=@id AND company_id=@company_id; SELECT @@ROWCOUNT AS deleted_count; END;');
EXEC(N'CREATE PROCEDURE dbo.inattend_scoped_delete_alert_channel @id NVARCHAR(64), @company_id NVARCHAR(64) AS BEGIN SET NOCOUNT ON; IF NOT EXISTS(SELECT 1 FROM dbo.inattend_company_scope_authorized(@company_id)) THROW 51000,''Verified company scope required.'',1; DELETE FROM dbo.alert_channels WHERE id=@id AND company_id=@company_id; SELECT @@ROWCOUNT AS deleted_count; END;');
EXEC(N'CREATE PROCEDURE dbo.inattend_scoped_delete_asset_events @asset_id NVARCHAR(64), @company_id NVARCHAR(64) AS BEGIN SET NOCOUNT ON; IF NOT EXISTS(SELECT 1 FROM dbo.inattend_company_scope_authorized(@company_id)) THROW 51000,''Verified company scope required.'',1; DELETE FROM dbo.asset_events WHERE asset_id=@asset_id AND company_id=@company_id; SELECT @@ROWCOUNT AS deleted_count; END;');
EXEC(N'CREATE PROCEDURE dbo.inattend_scoped_delete_leave_holiday @id NVARCHAR(64), @company_id NVARCHAR(64) AS BEGIN SET NOCOUNT ON; IF NOT EXISTS(SELECT 1 FROM dbo.inattend_company_scope_authorized(@company_id)) THROW 51000,''Verified company scope required.'',1; DELETE FROM dbo.leave_holidays WHERE id=@id AND company_id=@company_id; SELECT @@ROWCOUNT AS deleted_count; END;');
EXEC(N'CREATE PROCEDURE dbo.inattend_scoped_delete_company_asset @id NVARCHAR(64), @company_id NVARCHAR(64) AS BEGIN SET NOCOUNT ON; IF NOT EXISTS(SELECT 1 FROM dbo.inattend_company_scope_authorized(@company_id)) THROW 51000,''Verified company scope required.'',1; DELETE FROM dbo.company_assets WHERE id=@id AND company_id=@company_id; SELECT @@ROWCOUNT AS deleted_count; END;');
EXEC(N'CREATE PROCEDURE dbo.inattend_scoped_delete_leave_type @id NVARCHAR(64), @company_id NVARCHAR(64) AS BEGIN SET NOCOUNT ON; IF NOT EXISTS(SELECT 1 FROM dbo.inattend_company_scope_authorized(@company_id)) THROW 51000,''Verified company scope required.'',1; DELETE FROM dbo.leave_types WHERE id=@id AND company_id=@company_id; SELECT @@ROWCOUNT AS deleted_count; END;');
EXEC(N'CREATE PROCEDURE dbo.inattend_scoped_delete_import_mapping_profile @id NVARCHAR(64), @company_id NVARCHAR(64) AS BEGIN SET NOCOUNT ON; IF NOT EXISTS(SELECT 1 FROM dbo.inattend_company_scope_authorized(@company_id)) THROW 51000,''Verified company scope required.'',1; DELETE FROM dbo.import_mapping_profiles WHERE id=@id AND company_id=@company_id; SELECT @@ROWCOUNT AS deleted_count; END;');
EXEC(N'CREATE PROCEDURE dbo.inattend_scoped_delete_site_time_zones @site_id NVARCHAR(64), @company_id NVARCHAR(64) AS BEGIN SET NOCOUNT ON; IF NOT EXISTS(SELECT 1 FROM dbo.inattend_company_scope_authorized(@company_id)) THROW 51000,''Verified company scope required.'',1; DELETE FROM dbo.site_time_zones WHERE site_id=@site_id AND company_id=@company_id; SELECT @@ROWCOUNT AS deleted_count; END;');
EXEC(N'CREATE PROCEDURE dbo.inattend_scoped_delete_site @id NVARCHAR(64), @company_id NVARCHAR(64) AS BEGIN SET NOCOUNT ON; IF NOT EXISTS(SELECT 1 FROM dbo.inattend_company_scope_authorized(@company_id)) THROW 51000,''Verified company scope required.'',1; DELETE FROM dbo.sites WHERE id=@id AND company_id=@company_id; SELECT @@ROWCOUNT AS deleted_count; END;');
EXEC(N'CREATE PROCEDURE dbo.inattend_scoped_delete_org_master @id NVARCHAR(64), @company_id NVARCHAR(64) AS BEGIN SET NOCOUNT ON; IF NOT EXISTS(SELECT 1 FROM dbo.inattend_company_scope_authorized(@company_id)) THROW 51000,''Verified company scope required.'',1; DELETE FROM dbo.org_masters WHERE id=@id AND company_id=@company_id; SELECT @@ROWCOUNT AS deleted_count; END;');
EXEC(N'CREATE PROCEDURE dbo.inattend_scoped_delete_reporting_line @employee_id NVARCHAR(64), @company_id NVARCHAR(64) AS BEGIN SET NOCOUNT ON; IF NOT EXISTS(SELECT 1 FROM dbo.inattend_company_scope_authorized(@company_id)) THROW 51000,''Verified company scope required.'',1; DELETE FROM dbo.reporting_lines WHERE employee_id=@employee_id AND company_id=@company_id; SELECT @@ROWCOUNT AS deleted_count; END;');
EXEC(N'CREATE PROCEDURE dbo.inattend_scoped_delete_payroll_export_template @id NVARCHAR(64), @company_id NVARCHAR(64) AS BEGIN SET NOCOUNT ON; IF NOT EXISTS(SELECT 1 FROM dbo.inattend_company_scope_authorized(@company_id)) THROW 51000,''Verified company scope required.'',1; DELETE FROM dbo.payroll_export_templates WHERE id=@id AND company_id=@company_id; SELECT @@ROWCOUNT AS deleted_count; END;');
EXEC(N'CREATE PROCEDURE dbo.inattend_scoped_delete_pt_state_slabs @state_code NVARCHAR(32), @company_id NVARCHAR(64) AS BEGIN SET NOCOUNT ON; IF NOT EXISTS(SELECT 1 FROM dbo.inattend_company_scope_authorized(@company_id)) THROW 51000,''Verified company scope required.'',1; DELETE FROM dbo.pt_state_slabs WHERE state_code=@state_code AND company_id=@company_id; SELECT @@ROWCOUNT AS deleted_count; END;');
EXEC(N'CREATE PROCEDURE dbo.inattend_scoped_delete_salary_component @id NVARCHAR(64), @company_id NVARCHAR(64) AS BEGIN SET NOCOUNT ON; IF NOT EXISTS(SELECT 1 FROM dbo.inattend_company_scope_authorized(@company_id)) THROW 51000,''Verified company scope required.'',1; DELETE FROM dbo.salary_components WHERE id=@id AND company_id=@company_id; SELECT @@ROWCOUNT AS deleted_count; END;');
EXEC(N'CREATE PROCEDURE dbo.inattend_scoped_delete_salary_template @id NVARCHAR(64), @company_id NVARCHAR(64) AS BEGIN SET NOCOUNT ON; IF NOT EXISTS(SELECT 1 FROM dbo.inattend_company_scope_authorized(@company_id)) THROW 51000,''Verified company scope required.'',1; DELETE FROM dbo.salary_templates WHERE id=@id AND company_id=@company_id; SELECT @@ROWCOUNT AS deleted_count; END;');
EXEC(N'CREATE PROCEDURE dbo.inattend_scoped_delete_company_ip_allowlist @id NVARCHAR(64), @company_id NVARCHAR(64) AS BEGIN SET NOCOUNT ON; IF NOT EXISTS(SELECT 1 FROM dbo.inattend_company_scope_authorized(@company_id)) THROW 51000,''Verified company scope required.'',1; DELETE FROM dbo.company_ip_allowlist WHERE id=@id AND company_id=@company_id; SELECT @@ROWCOUNT AS deleted_count; END;');
EXEC(N'CREATE PROCEDURE dbo.inattend_scoped_delete_shift_master @id NVARCHAR(64), @company_id NVARCHAR(64) AS BEGIN SET NOCOUNT ON; IF NOT EXISTS(SELECT 1 FROM dbo.inattend_company_scope_authorized(@company_id)) THROW 51000,''Verified company scope required.'',1; DELETE FROM dbo.shift_masters WHERE id=@id AND company_id=@company_id; SELECT @@ROWCOUNT AS deleted_count; END;');
EXEC(N'CREATE PROCEDURE dbo.inattend_scoped_delete_company_announcement @id NVARCHAR(64), @company_id NVARCHAR(64) AS BEGIN SET NOCOUNT ON; IF NOT EXISTS(SELECT 1 FROM dbo.inattend_company_scope_authorized(@company_id)) THROW 51000,''Verified company scope required.'',1; DELETE FROM dbo.company_announcements WHERE id=@id AND company_id=@company_id; SELECT @@ROWCOUNT AS deleted_count; END;');
EXEC(N'CREATE PROCEDURE dbo.inattend_scoped_delete_external_code_mapping @id NVARCHAR(64), @tenant_id NVARCHAR(64), @company_id NVARCHAR(64) AS BEGIN SET NOCOUNT ON; IF NOT EXISTS(SELECT 1 FROM dbo.inattend_company_scope_authorized(@company_id)) OR NOT EXISTS(SELECT 1 FROM dbo.inattend_company_tenants WHERE company_id=@company_id AND tenant_id=@tenant_id) THROW 51000,''Verified company and tenant scope required.'',1; DELETE FROM dbo.external_code_mappings WHERE id=@id AND tenant_id=@tenant_id AND (company_id IS NULL OR company_id=@company_id); SELECT @@ROWCOUNT AS deleted_count; END;');
EXEC(N'CREATE PROCEDURE dbo.inattend_scoped_delete_integration_connection @id NVARCHAR(64), @tenant_id NVARCHAR(64), @company_id NVARCHAR(64) AS BEGIN SET NOCOUNT ON; IF NOT EXISTS(SELECT 1 FROM dbo.inattend_company_scope_authorized(@company_id)) OR NOT EXISTS(SELECT 1 FROM dbo.inattend_company_tenants WHERE company_id=@company_id AND tenant_id=@tenant_id) THROW 51000,''Verified company and tenant scope required.'',1; DELETE FROM dbo.integration_connections WHERE id=@id AND tenant_id=@tenant_id AND (company_id IS NULL OR company_id=@company_id); SELECT @@ROWCOUNT AS deleted_count; END;');

DECLARE @procedures TABLE (name SYSNAME NOT NULL PRIMARY KEY);
INSERT @procedures(name) VALUES
 (N'inattend_scoped_revoke_device_credential'),(N'inattend_scoped_delete_user_mfa'),(N'inattend_scoped_delete_alert_deliveries'),(N'inattend_scoped_delete_alert_rules_by_channel'),(N'inattend_scoped_delete_alert_rule'),(N'inattend_scoped_delete_alert_channel'),(N'inattend_scoped_delete_asset_events'),(N'inattend_scoped_delete_leave_holiday'),(N'inattend_scoped_delete_company_asset'),(N'inattend_scoped_delete_leave_type'),(N'inattend_scoped_delete_import_mapping_profile'),(N'inattend_scoped_delete_site_time_zones'),(N'inattend_scoped_delete_site'),(N'inattend_scoped_delete_org_master'),(N'inattend_scoped_delete_reporting_line'),(N'inattend_scoped_delete_payroll_export_template'),(N'inattend_scoped_delete_pt_state_slabs'),(N'inattend_scoped_delete_salary_component'),(N'inattend_scoped_delete_salary_template'),(N'inattend_scoped_delete_company_ip_allowlist'),(N'inattend_scoped_delete_shift_master'),(N'inattend_scoped_delete_company_announcement'),(N'inattend_scoped_delete_external_code_mapping'),(N'inattend_scoped_delete_integration_connection');
DECLARE @name SYSNAME;
DECLARE procedure_cursor CURSOR LOCAL FAST_FORWARD FOR SELECT name FROM @procedures;
OPEN procedure_cursor;
FETCH NEXT FROM procedure_cursor INTO @name;
WHILE @@FETCH_STATUS = 0
BEGIN
  SET @sql = N'REVOKE EXECUTE ON OBJECT::dbo.' + QUOTENAME(@name) + N' FROM public;';
  EXEC(@sql);
  SET @sql = N'ADD SIGNATURE TO OBJECT::dbo.' + QUOTENAME(@name) + N' BY CERTIFICATE inattend_scoped_cleanup_cert WITH PASSWORD=N''' + @pw + N''';';
  EXEC(@sql);
  FETCH NEXT FROM procedure_cursor INTO @name;
END;
CLOSE procedure_cursor;
DEALLOCATE procedure_cursor;
SET @sql = N'ALTER CERTIFICATE inattend_scoped_cleanup_cert REMOVE PRIVATE KEY;';
EXEC(@sql);
GO
