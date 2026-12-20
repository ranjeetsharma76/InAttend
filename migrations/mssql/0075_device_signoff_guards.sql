-- Additive network-engine equivalents of existing SQLite history guards.
CREATE TRIGGER inattend_device_binding_history_immutable ON device_site_bindings AFTER UPDATE,DELETE AS BEGIN SET NOCOUNT ON; IF EXISTS(SELECT 1 FROM deleted) THROW 51000,'Device site binding history is immutable',1; END;
GO
CREATE TRIGGER inattend_device_revocation_immutable ON device_credential_revocations AFTER UPDATE,DELETE AS BEGIN SET NOCOUNT ON; IF EXISTS(SELECT 1 FROM deleted) THROW 51000,'Device credential revocations are immutable',1; END;
GO
CREATE TRIGGER inattend_device_mapping_history_immutable ON device_mapping_history AFTER UPDATE,DELETE AS BEGIN SET NOCOUNT ON; IF EXISTS(SELECT 1 FROM deleted) THROW 51000,'Device mapping history is immutable',1; END;
GO
CREATE TRIGGER inattend_device_mapping_review_immutable ON device_mapping_reviews AFTER UPDATE,DELETE AS BEGIN SET NOCOUNT ON; IF EXISTS(SELECT 1 FROM deleted) THROW 51000,'Device mapping review is immutable',1; END;
GO
CREATE TRIGGER inattend_signoff_policy_immutable ON payroll_site_signoff_policies AFTER UPDATE,DELETE AS BEGIN SET NOCOUNT ON; IF EXISTS(SELECT 1 FROM deleted) THROW 51000,'Site sign-off records are immutable',1; END;
GO
CREATE TRIGGER inattend_signoff_immutable ON payroll_site_signoffs AFTER UPDATE,DELETE AS BEGIN SET NOCOUNT ON; IF EXISTS(SELECT 1 FROM deleted) THROW 51000,'Site sign-off records are immutable',1; END;
GO
CREATE TRIGGER inattend_signoff_withdrawal_immutable ON payroll_site_signoff_withdrawals AFTER UPDATE,DELETE AS BEGIN SET NOCOUNT ON; IF EXISTS(SELECT 1 FROM deleted) THROW 51000,'Site sign-off records are immutable',1; END;
GO
CREATE TRIGGER inattend_device_site_immutable ON devices AFTER UPDATE AS
BEGIN
 SET NOCOUNT ON;
 IF UPDATE(id) AND EXISTS(SELECT 1 FROM deleted WHERE site_id IS NOT NULL) THROW 51000,'Bound device identity is immutable',1;
 IF EXISTS(SELECT 1 FROM deleted d JOIN inserted i ON i.id=d.id WHERE d.site_id IS NOT NULL AND EXISTS(SELECT i.site_id,i.site_access_from EXCEPT SELECT d.site_id,d.site_access_from)) THROW 51000,'Device site binding is immutable',1;
END;
GO
CREATE TRIGGER inattend_signoff_policy_closing ON payroll_site_signoff_policies AFTER INSERT AS
BEGIN
 SET NOCOUNT ON;
 IF EXISTS(SELECT 1 FROM inserted i WHERE NOT EXISTS(SELECT 1 FROM payroll_reconciliation r WITH (UPDLOCK,HOLDLOCK) WHERE r.company_id=i.company_id AND r.draft_id=i.draft_id AND r.state='Closing')) THROW 51000,'Site sign-off requires reconciliation',1;
END;
GO
CREATE TRIGGER inattend_signoff_closing ON payroll_site_signoffs AFTER INSERT AS
BEGIN
 SET NOCOUNT ON;
 IF EXISTS(SELECT 1 FROM inserted i WHERE NOT EXISTS(SELECT 1 FROM payroll_reconciliation r WITH (UPDLOCK,HOLDLOCK) WHERE r.company_id=i.company_id AND r.draft_id=i.draft_id AND r.state='Closing')) THROW 51000,'Site sign-off requires reconciliation',1;
END;
GO
CREATE TRIGGER inattend_signoff_withdrawal_closing ON payroll_site_signoff_withdrawals AFTER INSERT AS
BEGIN
 SET NOCOUNT ON;
 IF EXISTS(SELECT 1 FROM inserted i WHERE NOT EXISTS(SELECT 1 FROM payroll_site_signoffs s JOIN payroll_reconciliation r WITH (UPDLOCK,HOLDLOCK) ON r.company_id=s.company_id AND r.draft_id=s.draft_id WHERE s.id=i.signoff_id AND s.company_id=i.company_id AND r.state='Closing')) THROW 51000,'Site sign-off requires reconciliation',1;
END;
