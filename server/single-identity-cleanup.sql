CREATE PROCEDURE dbo.inattend_single_identity_cleanup
    @operation nvarchar(64), @target nvarchar(400), @company nvarchar(64)
    AS BEGIN
    SET NOCOUNT ON;
    IF @@TRANCOUNT=0 OR @target IS NULL OR @company IS NULL OR
       COALESCE(CONVERT(nvarchar(64),SESSION_CONTEXT(N'inattend.company_id')),N'')<>@company OR
       NOT EXISTS(SELECT 1 FROM dbo.inattend_company_tenants m
         JOIN dbo.inattend_tenants t ON t.id=m.tenant_id
         WHERE m.company_id=@company AND m.tenant_id=N'__TENANT_ID__' AND t.status=N'Active')
      THROW 51000,'Active company transaction required.',1;
    IF @operation=N'alert_deliveries' BEGIN DELETE FROM dbo.[alert_deliveries] WHERE [channel_id]=@target AND company_id=@company; SELECT @@ROWCOUNT AS deleted_count; RETURN; END;
    IF @operation=N'alert_rules_by_channel' BEGIN DELETE FROM dbo.[alert_rules] WHERE [channel_id]=@target AND company_id=@company; SELECT @@ROWCOUNT AS deleted_count; RETURN; END;
    IF @operation=N'alert_rule' BEGIN DELETE FROM dbo.[alert_rules] WHERE [id]=@target AND company_id=@company; SELECT @@ROWCOUNT AS deleted_count; RETURN; END;
    IF @operation=N'alert_channel' BEGIN DELETE FROM dbo.[alert_channels] WHERE [id]=@target AND company_id=@company; SELECT @@ROWCOUNT AS deleted_count; RETURN; END;
    IF @operation=N'asset_events' BEGIN DELETE FROM dbo.[asset_events] WHERE [asset_id]=@target AND company_id=@company; SELECT @@ROWCOUNT AS deleted_count; RETURN; END;
    IF @operation=N'leave_holiday' BEGIN DELETE FROM dbo.[leave_holidays] WHERE [id]=@target AND company_id=@company; SELECT @@ROWCOUNT AS deleted_count; RETURN; END;
    IF @operation=N'company_asset' BEGIN DELETE FROM dbo.[company_assets] WHERE [id]=@target AND company_id=@company; SELECT @@ROWCOUNT AS deleted_count; RETURN; END;
    IF @operation=N'leave_type' BEGIN DELETE FROM dbo.[leave_types] WHERE [id]=@target AND company_id=@company; SELECT @@ROWCOUNT AS deleted_count; RETURN; END;
    IF @operation=N'import_mapping_profile' BEGIN DELETE FROM dbo.[import_mapping_profiles] WHERE [id]=@target AND company_id=@company; SELECT @@ROWCOUNT AS deleted_count; RETURN; END;
    IF @operation=N'site_time_zones' BEGIN DELETE FROM dbo.[site_time_zones] WHERE [site_id]=@target AND company_id=@company; SELECT @@ROWCOUNT AS deleted_count; RETURN; END;
    IF @operation=N'site' BEGIN DELETE FROM dbo.[sites] WHERE [id]=@target AND company_id=@company; SELECT @@ROWCOUNT AS deleted_count; RETURN; END;
    IF @operation=N'org_master' BEGIN DELETE FROM dbo.[org_masters] WHERE [id]=@target AND company_id=@company; SELECT @@ROWCOUNT AS deleted_count; RETURN; END;
    IF @operation=N'reporting_line' BEGIN DELETE FROM dbo.[reporting_lines] WHERE [employee_id]=@target AND company_id=@company; SELECT @@ROWCOUNT AS deleted_count; RETURN; END;
    IF @operation=N'payroll_export_template' BEGIN DELETE FROM dbo.[payroll_export_templates] WHERE [id]=@target AND company_id=@company; SELECT @@ROWCOUNT AS deleted_count; RETURN; END;
    IF @operation=N'pt_state_slabs' BEGIN DELETE FROM dbo.[pt_state_slabs] WHERE [state_code]=@target AND company_id=@company; SELECT @@ROWCOUNT AS deleted_count; RETURN; END;
    IF @operation=N'salary_component' BEGIN DELETE FROM dbo.[salary_components] WHERE [id]=@target AND company_id=@company; SELECT @@ROWCOUNT AS deleted_count; RETURN; END;
    IF @operation=N'salary_template' BEGIN DELETE FROM dbo.[salary_templates] WHERE [id]=@target AND company_id=@company; SELECT @@ROWCOUNT AS deleted_count; RETURN; END;
    IF @operation=N'company_ip_allowlist' BEGIN DELETE FROM dbo.[company_ip_allowlist] WHERE [id]=@target AND company_id=@company; SELECT @@ROWCOUNT AS deleted_count; RETURN; END;
    IF @operation=N'shift_master' BEGIN DELETE FROM dbo.[shift_masters] WHERE [id]=@target AND company_id=@company; SELECT @@ROWCOUNT AS deleted_count; RETURN; END;
    IF @operation=N'company_announcement' BEGIN DELETE FROM dbo.[company_announcements] WHERE [id]=@target AND company_id=@company; SELECT @@ROWCOUNT AS deleted_count; RETURN; END;
    THROW 51000,'Unknown cleanup operation.',1;
    END;
