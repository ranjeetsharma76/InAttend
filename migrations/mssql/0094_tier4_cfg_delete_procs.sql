-- Migration 0094: Complete Tier 4 config/master/integration zero-DELETE procs (21 procs, 20 tables, SQL Server).
-- Uses EXECUTE AS CALLER digitally signed by login-less certificate user (inattend_cfgdel_signer)
-- so USER_NAME() stays the caller login and satisfies ALL 3 generated RLS policies (Policy 1 & Policy 2).
-- One-time random passphrase (no database master key required); private key removed immediately; replay-safe.
-- Does NOT weaken DENY ... TO public in 0071, 0073, or 0080. Zero automatic runtime GRANTs issued.
SET QUOTED_IDENTIFIER ON;
SET ANSI_NULLS ON;
GO
IF NOT EXISTS (SELECT 1 FROM sys.certificates WHERE name = N'inattend_cfgdel_cert' AND pvt_key_encryption_type = N'NA')
BEGIN
  DECLARE @cPw NVARCHAR(128) = CONVERT(NVARCHAR(128), CRYPT_GEN_RANDOM(32), 2) + N'!aZ9';
  DECLARE @cSql NVARCHAR(MAX);

  IF CERT_ID(N'inattend_cfgdel_cert') IS NULL
  BEGIN
    SET @cSql = N'CREATE CERTIFICATE inattend_cfgdel_cert ENCRYPTION BY PASSWORD = N''' + @cPw + N''' WITH SUBJECT = N''inAttend Tier 4 RLS-safe zero-DELETE procedure signer'', EXPIRY_DATE = ''2099-12-31'';';
    EXEC(@cSql);
  END;

  IF DATABASE_PRINCIPAL_ID(N'inattend_cfgdel_signer') IS NULL
    CREATE USER inattend_cfgdel_signer FROM CERTIFICATE inattend_cfgdel_cert;

  GRANT SELECT, DELETE ON OBJECT::dbo.alert_rules TO [inattend_cfgdel_signer];
  GRANT SELECT, DELETE ON OBJECT::dbo.alert_channels TO [inattend_cfgdel_signer];
  GRANT SELECT, DELETE ON OBJECT::dbo.leave_holidays TO [inattend_cfgdel_signer];
  GRANT SELECT, DELETE ON OBJECT::dbo.company_assets TO [inattend_cfgdel_signer];
  GRANT SELECT, DELETE ON OBJECT::dbo.leave_types TO [inattend_cfgdel_signer];
  GRANT SELECT, DELETE ON OBJECT::dbo.device_employee_mappings TO [inattend_cfgdel_signer];
  GRANT SELECT, DELETE ON OBJECT::dbo.site_time_zones TO [inattend_cfgdel_signer];
  GRANT SELECT, DELETE ON OBJECT::dbo.sites TO [inattend_cfgdel_signer];
  GRANT SELECT, DELETE ON OBJECT::dbo.org_masters TO [inattend_cfgdel_signer];
  GRANT SELECT, DELETE ON OBJECT::dbo.reporting_lines TO [inattend_cfgdel_signer];
  GRANT SELECT, DELETE ON OBJECT::dbo.payroll_export_templates TO [inattend_cfgdel_signer];
  GRANT SELECT, DELETE ON OBJECT::dbo.pt_state_slabs TO [inattend_cfgdel_signer];
  GRANT SELECT, DELETE ON OBJECT::dbo.salary_components TO [inattend_cfgdel_signer];
  GRANT SELECT, DELETE ON OBJECT::dbo.salary_templates TO [inattend_cfgdel_signer];
  GRANT SELECT, DELETE ON OBJECT::dbo.company_ip_allowlist TO [inattend_cfgdel_signer];
  GRANT SELECT, DELETE ON OBJECT::dbo.shift_masters TO [inattend_cfgdel_signer];
  GRANT SELECT, DELETE ON OBJECT::dbo.company_announcements TO [inattend_cfgdel_signer];
  GRANT SELECT, DELETE ON OBJECT::dbo.import_mapping_profiles TO [inattend_cfgdel_signer];
  GRANT SELECT, DELETE ON OBJECT::dbo.external_code_mappings TO [inattend_cfgdel_signer];
  GRANT SELECT, DELETE ON OBJECT::dbo.integration_connections TO [inattend_cfgdel_signer];

  EXEC(N'CREATE OR ALTER PROCEDURE dbo.inattend_delete_alert_rules_by_channel @channel_id NVARCHAR(64), @company_id NVARCHAR(64) AS BEGIN SET NOCOUNT ON; DELETE FROM dbo.alert_rules WHERE channel_id = @channel_id AND company_id = @company_id; SELECT @@ROWCOUNT AS deleted_count; END;');
  EXEC(N'CREATE OR ALTER PROCEDURE dbo.inattend_delete_alert_rule @id NVARCHAR(64), @company_id NVARCHAR(64) AS BEGIN SET NOCOUNT ON; DELETE FROM dbo.alert_rules WHERE id = @id AND company_id = @company_id; SELECT @@ROWCOUNT AS deleted_count; END;');
  EXEC(N'CREATE OR ALTER PROCEDURE dbo.inattend_delete_alert_channel @id NVARCHAR(64), @company_id NVARCHAR(64) AS BEGIN SET NOCOUNT ON; DELETE FROM dbo.alert_channels WHERE id = @id AND company_id = @company_id; SELECT @@ROWCOUNT AS deleted_count; END;');
  EXEC(N'CREATE OR ALTER PROCEDURE dbo.inattend_delete_leave_holiday @id NVARCHAR(64), @company_id NVARCHAR(64) AS BEGIN SET NOCOUNT ON; DELETE FROM dbo.leave_holidays WHERE id = @id AND company_id = @company_id; SELECT @@ROWCOUNT AS deleted_count; END;');
  EXEC(N'CREATE OR ALTER PROCEDURE dbo.inattend_delete_company_asset @id NVARCHAR(64), @company_id NVARCHAR(64) AS BEGIN SET NOCOUNT ON; DELETE FROM dbo.company_assets WHERE id = @id AND company_id = @company_id; SELECT @@ROWCOUNT AS deleted_count; END;');
  EXEC(N'CREATE OR ALTER PROCEDURE dbo.inattend_delete_leave_type @id NVARCHAR(64), @company_id NVARCHAR(64) AS BEGIN SET NOCOUNT ON; DELETE FROM dbo.leave_types WHERE id = @id AND company_id = @company_id; SELECT @@ROWCOUNT AS deleted_count; END;');
  EXEC(N'CREATE OR ALTER PROCEDURE dbo.inattend_delete_device_employee_mappings @employee_id NVARCHAR(64), @company_id NVARCHAR(64) AS BEGIN SET NOCOUNT ON; DELETE FROM dbo.device_employee_mappings WHERE employee_id = @employee_id AND company_id = @company_id; SELECT @@ROWCOUNT AS deleted_count; END;');
  EXEC(N'CREATE OR ALTER PROCEDURE dbo.inattend_delete_site_time_zones @site_id NVARCHAR(64), @company_id NVARCHAR(64) AS BEGIN SET NOCOUNT ON; DELETE FROM dbo.site_time_zones WHERE site_id = @site_id AND company_id = @company_id; SELECT @@ROWCOUNT AS deleted_count; END;');
  EXEC(N'CREATE OR ALTER PROCEDURE dbo.inattend_delete_site @id NVARCHAR(64), @company_id NVARCHAR(64) AS BEGIN SET NOCOUNT ON; DELETE FROM dbo.sites WHERE id = @id AND company_id = @company_id; SELECT @@ROWCOUNT AS deleted_count; END;');
  EXEC(N'CREATE OR ALTER PROCEDURE dbo.inattend_delete_org_master @id NVARCHAR(64), @company_id NVARCHAR(64) AS BEGIN SET NOCOUNT ON; DELETE FROM dbo.org_masters WHERE id = @id AND company_id = @company_id; SELECT @@ROWCOUNT AS deleted_count; END;');
  EXEC(N'CREATE OR ALTER PROCEDURE dbo.inattend_delete_reporting_line @employee_id NVARCHAR(64), @company_id NVARCHAR(64) AS BEGIN SET NOCOUNT ON; DELETE FROM dbo.reporting_lines WHERE employee_id = @employee_id AND company_id = @company_id; SELECT @@ROWCOUNT AS deleted_count; END;');
  EXEC(N'CREATE OR ALTER PROCEDURE dbo.inattend_delete_payroll_export_template @id NVARCHAR(64), @company_id NVARCHAR(64) AS BEGIN SET NOCOUNT ON; DELETE FROM dbo.payroll_export_templates WHERE id = @id AND company_id = @company_id; SELECT @@ROWCOUNT AS deleted_count; END;');
  EXEC(N'CREATE OR ALTER PROCEDURE dbo.inattend_delete_pt_state_slabs @state_code NVARCHAR(32), @company_id NVARCHAR(64) AS BEGIN SET NOCOUNT ON; DELETE FROM dbo.pt_state_slabs WHERE state_code = @state_code AND company_id = @company_id; SELECT @@ROWCOUNT AS deleted_count; END;');
  EXEC(N'CREATE OR ALTER PROCEDURE dbo.inattend_delete_salary_component @id NVARCHAR(64), @company_id NVARCHAR(64) AS BEGIN SET NOCOUNT ON; DELETE FROM dbo.salary_components WHERE id = @id AND company_id = @company_id; SELECT @@ROWCOUNT AS deleted_count; END;');
  EXEC(N'CREATE OR ALTER PROCEDURE dbo.inattend_delete_salary_template @id NVARCHAR(64), @company_id NVARCHAR(64) AS BEGIN SET NOCOUNT ON; DELETE FROM dbo.salary_templates WHERE id = @id AND company_id = @company_id; SELECT @@ROWCOUNT AS deleted_count; END;');
  EXEC(N'CREATE OR ALTER PROCEDURE dbo.inattend_delete_company_ip_allowlist @id NVARCHAR(64), @company_id NVARCHAR(64) AS BEGIN SET NOCOUNT ON; DELETE FROM dbo.company_ip_allowlist WHERE id = @id AND company_id = @company_id; SELECT @@ROWCOUNT AS deleted_count; END;');
  EXEC(N'CREATE OR ALTER PROCEDURE dbo.inattend_delete_shift_master @id NVARCHAR(64), @company_id NVARCHAR(64) AS BEGIN SET NOCOUNT ON; DELETE FROM dbo.shift_masters WHERE id = @id AND company_id = @company_id; SELECT @@ROWCOUNT AS deleted_count; END;');
  EXEC(N'CREATE OR ALTER PROCEDURE dbo.inattend_delete_company_announcement @id NVARCHAR(64), @company_id NVARCHAR(64) AS BEGIN SET NOCOUNT ON; DELETE FROM dbo.company_announcements WHERE id = @id AND company_id = @company_id; SELECT @@ROWCOUNT AS deleted_count; END;');
  EXEC(N'CREATE OR ALTER PROCEDURE dbo.inattend_delete_import_mapping_profile @id NVARCHAR(64), @company_id NVARCHAR(64) AS BEGIN SET NOCOUNT ON; DELETE FROM dbo.import_mapping_profiles WHERE id = @id AND company_id = @company_id; SELECT @@ROWCOUNT AS deleted_count; END;');
  EXEC(N'CREATE OR ALTER PROCEDURE dbo.inattend_delete_external_code_mapping @id NVARCHAR(64), @tenant_id NVARCHAR(64), @company_id NVARCHAR(64) AS BEGIN SET NOCOUNT ON; DELETE FROM dbo.external_code_mappings WHERE id = @id AND tenant_id = @tenant_id AND (company_id IS NULL OR company_id = @company_id); SELECT @@ROWCOUNT AS deleted_count; END;');
  EXEC(N'CREATE OR ALTER PROCEDURE dbo.inattend_delete_integration_connection @id NVARCHAR(64), @tenant_id NVARCHAR(64), @company_id NVARCHAR(64) AS BEGIN SET NOCOUNT ON; DELETE FROM dbo.integration_connections WHERE id = @id AND tenant_id = @tenant_id AND (company_id IS NULL OR company_id = @company_id); SELECT @@ROWCOUNT AS deleted_count; END;');

  REVOKE EXECUTE ON OBJECT::dbo.inattend_delete_alert_rules_by_channel FROM public;
  REVOKE EXECUTE ON OBJECT::dbo.inattend_delete_alert_rule FROM public;
  REVOKE EXECUTE ON OBJECT::dbo.inattend_delete_alert_channel FROM public;
  REVOKE EXECUTE ON OBJECT::dbo.inattend_delete_leave_holiday FROM public;
  REVOKE EXECUTE ON OBJECT::dbo.inattend_delete_company_asset FROM public;
  REVOKE EXECUTE ON OBJECT::dbo.inattend_delete_leave_type FROM public;
  REVOKE EXECUTE ON OBJECT::dbo.inattend_delete_device_employee_mappings FROM public;
  REVOKE EXECUTE ON OBJECT::dbo.inattend_delete_site_time_zones FROM public;
  REVOKE EXECUTE ON OBJECT::dbo.inattend_delete_site FROM public;
  REVOKE EXECUTE ON OBJECT::dbo.inattend_delete_org_master FROM public;
  REVOKE EXECUTE ON OBJECT::dbo.inattend_delete_reporting_line FROM public;
  REVOKE EXECUTE ON OBJECT::dbo.inattend_delete_payroll_export_template FROM public;
  REVOKE EXECUTE ON OBJECT::dbo.inattend_delete_pt_state_slabs FROM public;
  REVOKE EXECUTE ON OBJECT::dbo.inattend_delete_salary_component FROM public;
  REVOKE EXECUTE ON OBJECT::dbo.inattend_delete_salary_template FROM public;
  REVOKE EXECUTE ON OBJECT::dbo.inattend_delete_company_ip_allowlist FROM public;
  REVOKE EXECUTE ON OBJECT::dbo.inattend_delete_shift_master FROM public;
  REVOKE EXECUTE ON OBJECT::dbo.inattend_delete_company_announcement FROM public;
  REVOKE EXECUTE ON OBJECT::dbo.inattend_delete_import_mapping_profile FROM public;
  REVOKE EXECUTE ON OBJECT::dbo.inattend_delete_external_code_mapping FROM public;
  REVOKE EXECUTE ON OBJECT::dbo.inattend_delete_integration_connection FROM public;

  SET @cSql =
      N'ADD SIGNATURE TO OBJECT::dbo.inattend_delete_alert_rules_by_channel BY CERTIFICATE inattend_cfgdel_cert WITH PASSWORD = N''' + @cPw + N'''; '
    + N'ADD SIGNATURE TO OBJECT::dbo.inattend_delete_alert_rule BY CERTIFICATE inattend_cfgdel_cert WITH PASSWORD = N''' + @cPw + N'''; '
    + N'ADD SIGNATURE TO OBJECT::dbo.inattend_delete_alert_channel BY CERTIFICATE inattend_cfgdel_cert WITH PASSWORD = N''' + @cPw + N'''; '
    + N'ADD SIGNATURE TO OBJECT::dbo.inattend_delete_leave_holiday BY CERTIFICATE inattend_cfgdel_cert WITH PASSWORD = N''' + @cPw + N'''; '
    + N'ADD SIGNATURE TO OBJECT::dbo.inattend_delete_company_asset BY CERTIFICATE inattend_cfgdel_cert WITH PASSWORD = N''' + @cPw + N'''; '
    + N'ADD SIGNATURE TO OBJECT::dbo.inattend_delete_leave_type BY CERTIFICATE inattend_cfgdel_cert WITH PASSWORD = N''' + @cPw + N'''; '
    + N'ADD SIGNATURE TO OBJECT::dbo.inattend_delete_device_employee_mappings BY CERTIFICATE inattend_cfgdel_cert WITH PASSWORD = N''' + @cPw + N'''; '
    + N'ADD SIGNATURE TO OBJECT::dbo.inattend_delete_site_time_zones BY CERTIFICATE inattend_cfgdel_cert WITH PASSWORD = N''' + @cPw + N'''; '
    + N'ADD SIGNATURE TO OBJECT::dbo.inattend_delete_site BY CERTIFICATE inattend_cfgdel_cert WITH PASSWORD = N''' + @cPw + N'''; '
    + N'ADD SIGNATURE TO OBJECT::dbo.inattend_delete_org_master BY CERTIFICATE inattend_cfgdel_cert WITH PASSWORD = N''' + @cPw + N'''; '
    + N'ADD SIGNATURE TO OBJECT::dbo.inattend_delete_reporting_line BY CERTIFICATE inattend_cfgdel_cert WITH PASSWORD = N''' + @cPw + N'''; '
    + N'ADD SIGNATURE TO OBJECT::dbo.inattend_delete_payroll_export_template BY CERTIFICATE inattend_cfgdel_cert WITH PASSWORD = N''' + @cPw + N'''; '
    + N'ADD SIGNATURE TO OBJECT::dbo.inattend_delete_pt_state_slabs BY CERTIFICATE inattend_cfgdel_cert WITH PASSWORD = N''' + @cPw + N'''; '
    + N'ADD SIGNATURE TO OBJECT::dbo.inattend_delete_salary_component BY CERTIFICATE inattend_cfgdel_cert WITH PASSWORD = N''' + @cPw + N'''; '
    + N'ADD SIGNATURE TO OBJECT::dbo.inattend_delete_salary_template BY CERTIFICATE inattend_cfgdel_cert WITH PASSWORD = N''' + @cPw + N'''; '
    + N'ADD SIGNATURE TO OBJECT::dbo.inattend_delete_company_ip_allowlist BY CERTIFICATE inattend_cfgdel_cert WITH PASSWORD = N''' + @cPw + N'''; '
    + N'ADD SIGNATURE TO OBJECT::dbo.inattend_delete_shift_master BY CERTIFICATE inattend_cfgdel_cert WITH PASSWORD = N''' + @cPw + N'''; '
    + N'ADD SIGNATURE TO OBJECT::dbo.inattend_delete_company_announcement BY CERTIFICATE inattend_cfgdel_cert WITH PASSWORD = N''' + @cPw + N'''; '
    + N'ADD SIGNATURE TO OBJECT::dbo.inattend_delete_import_mapping_profile BY CERTIFICATE inattend_cfgdel_cert WITH PASSWORD = N''' + @cPw + N'''; '
    + N'ADD SIGNATURE TO OBJECT::dbo.inattend_delete_external_code_mapping BY CERTIFICATE inattend_cfgdel_cert WITH PASSWORD = N''' + @cPw + N'''; '
    + N'ADD SIGNATURE TO OBJECT::dbo.inattend_delete_integration_connection BY CERTIFICATE inattend_cfgdel_cert WITH PASSWORD = N''' + @cPw + N'''; '
    + N'ALTER CERTIFICATE inattend_cfgdel_cert REMOVE PRIVATE KEY;';
  EXEC(@cSql);
END;
GO
