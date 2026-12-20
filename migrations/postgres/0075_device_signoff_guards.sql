-- Additive network-engine equivalents of existing SQLite history guards.
CREATE TRIGGER inattend_device_binding_history_immutable BEFORE UPDATE OR DELETE ON device_site_bindings FOR EACH ROW EXECUTE FUNCTION inattend_immutable_guard();
-- @batch
CREATE TRIGGER inattend_device_revocation_immutable BEFORE UPDATE OR DELETE ON device_credential_revocations FOR EACH ROW EXECUTE FUNCTION inattend_immutable_guard();
-- @batch
CREATE TRIGGER inattend_device_mapping_history_immutable BEFORE UPDATE OR DELETE ON device_mapping_history FOR EACH ROW EXECUTE FUNCTION inattend_immutable_guard();
-- @batch
CREATE TRIGGER inattend_device_mapping_review_immutable BEFORE UPDATE OR DELETE ON device_mapping_reviews FOR EACH ROW EXECUTE FUNCTION inattend_immutable_guard();
-- @batch
CREATE TRIGGER inattend_signoff_policy_immutable BEFORE UPDATE OR DELETE ON payroll_site_signoff_policies FOR EACH ROW EXECUTE FUNCTION inattend_immutable_guard();
-- @batch
CREATE TRIGGER inattend_signoff_immutable BEFORE UPDATE OR DELETE ON payroll_site_signoffs FOR EACH ROW EXECUTE FUNCTION inattend_immutable_guard();
-- @batch
CREATE TRIGGER inattend_signoff_withdrawal_immutable BEFORE UPDATE OR DELETE ON payroll_site_signoff_withdrawals FOR EACH ROW EXECUTE FUNCTION inattend_immutable_guard();
-- @batch
CREATE FUNCTION inattend_device_site_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF OLD.site_id IS NOT NULL AND (NEW.site_id IS DISTINCT FROM OLD.site_id OR NEW.site_access_from IS DISTINCT FROM OLD.site_access_from) THEN
  RAISE EXCEPTION 'Device site binding is immutable';
 END IF;
 RETURN NEW;
END $$;
-- @batch
CREATE TRIGGER inattend_device_site_immutable BEFORE UPDATE OF site_id,site_access_from ON devices FOR EACH ROW EXECUTE FUNCTION inattend_device_site_guard();
-- @batch
CREATE FUNCTION inattend_signoff_closing_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE current_state varchar;
BEGIN
 SELECT state INTO current_state FROM payroll_reconciliation WHERE company_id=NEW.company_id AND draft_id=NEW.draft_id FOR SHARE;
 IF current_state IS DISTINCT FROM 'Closing' THEN RAISE EXCEPTION 'Site sign-off requires reconciliation'; END IF;
 RETURN NEW;
END $$;
-- @batch
CREATE TRIGGER inattend_signoff_policy_closing BEFORE INSERT ON payroll_site_signoff_policies FOR EACH ROW EXECUTE FUNCTION inattend_signoff_closing_guard();
-- @batch
CREATE TRIGGER inattend_signoff_closing BEFORE INSERT ON payroll_site_signoffs FOR EACH ROW EXECUTE FUNCTION inattend_signoff_closing_guard();
-- @batch
CREATE FUNCTION inattend_signoff_withdrawal_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE current_state varchar;
BEGIN
 SELECT r.state INTO current_state FROM payroll_site_signoffs s JOIN payroll_reconciliation r ON r.company_id=s.company_id AND r.draft_id=s.draft_id WHERE s.id=NEW.signoff_id AND s.company_id=NEW.company_id FOR SHARE OF r;
 IF current_state IS DISTINCT FROM 'Closing' THEN RAISE EXCEPTION 'Site sign-off requires reconciliation'; END IF;
 RETURN NEW;
END $$;
-- @batch
CREATE TRIGGER inattend_signoff_withdrawal_closing BEFORE INSERT ON payroll_site_signoff_withdrawals FOR EACH ROW EXECUTE FUNCTION inattend_signoff_withdrawal_guard();
