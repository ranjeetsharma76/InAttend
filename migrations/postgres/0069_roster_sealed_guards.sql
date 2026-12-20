-- Additive guard migration; 0068 remains reserved for same-date replacement.
CREATE FUNCTION inattend_roster_identity_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP='INSERT' THEN
  INSERT INTO roster_identities(id,company_id,employee_id,created_at) VALUES(NEW.id,NEW.company_id,NEW.employee_id,NEW.created_at);
  RETURN NEW;
 END IF;
 IF TG_OP='UPDATE' AND (OLD.company_id<>NEW.company_id OR OLD.employee_id<>NEW.employee_id) THEN RAISE EXCEPTION 'Roster identity owner is immutable'; END IF;
 IF OLD.status='Cancelled' THEN RAISE EXCEPTION 'Cancelled rosters are immutable'; END IF;
 IF TG_OP='DELETE' THEN RETURN OLD; END IF;
 RETURN NEW;
END $$;
-- @batch
CREATE TRIGGER inattend_roster_identity AFTER INSERT ON shift_rosters FOR EACH ROW EXECUTE FUNCTION inattend_roster_identity_guard();
-- @batch
CREATE TRIGGER inattend_roster_immutable BEFORE UPDATE OR DELETE ON shift_rosters FOR EACH ROW EXECUTE FUNCTION inattend_roster_identity_guard();
-- @batch
CREATE FUNCTION inattend_immutable_guard() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION '% are immutable',TG_TABLE_NAME; END $$;
-- @batch
CREATE TRIGGER inattend_roster_identity_immutable BEFORE UPDATE OR DELETE ON roster_identities FOR EACH ROW EXECUTE FUNCTION inattend_immutable_guard();
-- @batch
CREATE TRIGGER inattend_roster_revision_immutable BEFORE UPDATE OR DELETE ON shift_roster_revisions FOR EACH ROW EXECUTE FUNCTION inattend_immutable_guard();
-- @batch
CREATE TRIGGER inattend_sealed_snapshot_immutable BEFORE UPDATE OR DELETE ON payroll_sealed_snapshots FOR EACH ROW EXECUTE FUNCTION inattend_immutable_guard();
-- @batch
CREATE FUNCTION inattend_roster_sealed_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP IN ('UPDATE','DELETE') AND EXISTS(SELECT 1 FROM payroll_period_drafts d JOIN payroll_reconciliation p ON p.company_id=d.company_id AND p.draft_id=d.id AND p.state='Sealed' WHERE d.company_id=OLD.company_id AND d.period=left(OLD.shift_date,7)) THEN RAISE EXCEPTION 'Sealed period source is locked'; END IF;
 IF TG_OP IN ('INSERT','UPDATE') AND EXISTS(SELECT 1 FROM payroll_period_drafts d JOIN payroll_reconciliation p ON p.company_id=d.company_id AND p.draft_id=d.id AND p.state='Sealed' WHERE d.company_id=NEW.company_id AND d.period=left(NEW.shift_date,7)) THEN RAISE EXCEPTION 'Sealed period source is locked'; END IF;
 IF TG_OP='DELETE' THEN RETURN OLD; END IF;
 RETURN NEW;
END $$;
-- @batch
CREATE TRIGGER inattend_roster_sealed BEFORE INSERT OR UPDATE OR DELETE ON shift_rosters FOR EACH ROW EXECUTE FUNCTION inattend_roster_sealed_guard();
-- @batch
CREATE FUNCTION inattend_sealed_time_match(p_company varchar,p_employee varchar,p_instant varchar) RETURNS boolean LANGUAGE plpgsql AS $$
DECLARE t timestamptz; shifts integer; candidate_count integer; hit boolean;
BEGIN
 BEGIN t:=p_instant::timestamptz; EXCEPTION WHEN OTHERS THEN RETURN true; END;
 SELECT count(*),coalesce(bool_or(EXISTS(SELECT 1 FROM payroll_period_drafts d JOIN payroll_reconciliation p ON p.company_id=d.company_id AND p.draft_id=d.id AND p.state='Sealed' WHERE d.company_id=p_company AND d.period=left(r.shift_date,7))),false) INTO shifts,hit FROM active_shift_rosters r WHERE r.company_id=p_company AND r.employee_id=p_employee AND r.capture_start<=p_instant AND r.capture_end>p_instant;
 IF shifts>0 THEN RETURN hit; END IF;
 BEGIN
  WITH dates AS (SELECT a.effective_from,a.effective_to,(t AT TIME ZONE coalesce(z.time_zone,s.time_zone))::date AS local_day,z.effective_from AS zone_from,z.site_id FROM employee_assignments a JOIN sites s ON s.id=a.site_id AND s.company_id=a.company_id LEFT JOIN site_time_zones z ON z.site_id=s.id AND z.company_id=s.company_id WHERE a.company_id=p_company AND a.employee_id=p_employee), candidates AS (SELECT local_day FROM dates x WHERE x.effective_from<=x.local_day::text AND (x.effective_to IS NULL OR x.effective_to>=x.local_day::text) AND (x.zone_from IS NULL OR (x.zone_from<=x.local_day::text AND NOT EXISTS(SELECT 1 FROM site_time_zones later WHERE later.company_id=p_company AND later.site_id=x.site_id AND later.effective_from>x.zone_from AND later.effective_from<=x.local_day::text)))) SELECT count(*),coalesce(bool_or(EXISTS(SELECT 1 FROM payroll_period_drafts d JOIN payroll_reconciliation p ON p.company_id=d.company_id AND p.draft_id=d.id AND p.state='Sealed' WHERE d.company_id=p_company AND d.period=to_char(c.local_day,'YYYY-MM'))),false) INTO candidate_count,hit FROM candidates c;
 EXCEPTION WHEN OTHERS THEN candidate_count:=0; END;
 IF candidate_count=1 THEN RETURN hit; END IF;
 RETURN EXISTS(SELECT 1 FROM payroll_period_drafts d JOIN payroll_reconciliation p ON p.company_id=d.company_id AND p.draft_id=d.id AND p.state='Sealed' WHERE d.company_id=p_company AND to_date(d.period||'-01','YYYY-MM-DD')<=((t AT TIME ZONE 'UTC')::date+2) AND (to_date(d.period||'-01','YYYY-MM-DD')+interval '1 month')>((t AT TIME ZONE 'UTC')::date-2));
END $$;
-- @batch
CREATE FUNCTION inattend_sealed_time_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP IN ('UPDATE','DELETE') AND inattend_sealed_time_match(OLD.company_id,OLD.employee_id,OLD.occurred_at) THEN RAISE EXCEPTION 'Sealed period source is locked'; END IF;
 IF TG_OP IN ('INSERT','UPDATE') AND inattend_sealed_time_match(NEW.company_id,NEW.employee_id,NEW.occurred_at) THEN RAISE EXCEPTION 'Sealed period source is locked'; END IF;
 IF TG_OP='DELETE' THEN RETURN OLD; END IF;
 RETURN NEW;
END $$;
-- @batch
CREATE TRIGGER inattend_punch_sealed BEFORE INSERT OR UPDATE OR DELETE ON punches FOR EACH ROW EXECUTE FUNCTION inattend_sealed_time_guard();
-- @batch
CREATE TRIGGER inattend_regularization_sealed BEFORE INSERT OR UPDATE OR DELETE ON regularization_requests FOR EACH ROW EXECUTE FUNCTION inattend_sealed_time_guard();
