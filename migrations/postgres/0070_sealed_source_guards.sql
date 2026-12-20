-- Additive protected-source guards. Existing migrations remain unchanged.
CREATE FUNCTION inattend_period_overlap(p_company varchar,p_from varchar,p_to varchar) RETURNS boolean LANGUAGE sql STABLE AS $$
 SELECT EXISTS(SELECT 1 FROM payroll_period_drafts d JOIN payroll_reconciliation p ON p.company_id=d.company_id AND p.draft_id=d.id AND p.state='Sealed' WHERE d.company_id=p_company AND d.period||'-01'<=p_to AND (to_date(d.period||'-01','YYYY-MM-DD')+interval '1 month')::date>p_from::date)
$$;
-- @batch
CREATE FUNCTION inattend_source_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE row_data jsonb; company varchar; start_day varchar; end_day varchar; ref record;
BEGIN
 FOR row_data IN SELECT x FROM (SELECT CASE WHEN TG_OP<>'INSERT' THEN to_jsonb(OLD) END AS x UNION ALL SELECT CASE WHEN TG_OP<>'DELETE' THEN to_jsonb(NEW) END) rows WHERE x IS NOT NULL LOOP
  company:=row_data->>'company_id';start_day:=NULL;end_day:=NULL;
  CASE TG_TABLE_NAME
   WHEN 'leave_requests' THEN start_day:=row_data->>'start_date';end_day:=row_data->>'end_date';
   WHEN 'payroll_confirmed_absences' THEN start_day:=row_data->>'absence_date';end_day:=start_day;
   WHEN 'leave_holidays' THEN start_day:=row_data->>'holiday_date';end_day:=start_day;
   WHEN 'optional_holidays' THEN start_day:=row_data->>'holiday_date';end_day:=start_day;
   WHEN 'holiday_requests' THEN SELECT holiday_date INTO start_day FROM optional_holidays WHERE id=row_data->>'holiday_id' AND company_id=company;end_day:=start_day;
   WHEN 'overtime_requests' THEN SELECT shift_date INTO start_day FROM shift_rosters WHERE id=row_data->>'roster_id' AND company_id=company;end_day:=start_day;
  END CASE;
  IF start_day IS NOT NULL AND inattend_period_overlap(company,start_day,end_day) THEN RAISE EXCEPTION 'Sealed period source is locked'; END IF;
 END LOOP;
 IF TG_OP='DELETE' THEN RETURN OLD; END IF; RETURN NEW;
END $$;
-- @batch
CREATE TRIGGER inattend_leave_source_guard BEFORE INSERT OR UPDATE OR DELETE ON leave_requests FOR EACH ROW EXECUTE FUNCTION inattend_source_guard();
-- @batch
CREATE TRIGGER inattend_absence_source_guard BEFORE INSERT OR UPDATE OR DELETE ON payroll_confirmed_absences FOR EACH ROW EXECUTE FUNCTION inattend_source_guard();
-- @batch
CREATE TRIGGER inattend_holiday_source_guard BEFORE INSERT OR UPDATE OR DELETE ON leave_holidays FOR EACH ROW EXECUTE FUNCTION inattend_source_guard();
-- @batch
CREATE TRIGGER inattend_optional_source_guard BEFORE INSERT OR UPDATE OR DELETE ON optional_holidays FOR EACH ROW EXECUTE FUNCTION inattend_source_guard();
-- @batch
CREATE TRIGGER inattend_holiday_request_guard BEFORE INSERT OR UPDATE OR DELETE ON holiday_requests FOR EACH ROW EXECUTE FUNCTION inattend_source_guard();
-- @batch
CREATE TRIGGER inattend_overtime_source_guard BEFORE INSERT OR UPDATE OR DELETE ON overtime_requests FOR EACH ROW EXECUTE FUNCTION inattend_source_guard();
-- @batch
CREATE TRIGGER inattend_calculation_immutable BEFORE UPDATE OR DELETE ON payroll_calculation_versions FOR EACH ROW EXECUTE FUNCTION inattend_immutable_guard();
-- @batch
CREATE TRIGGER inattend_leave_ledger_immutable BEFORE UPDATE OR DELETE ON leave_ledger FOR EACH ROW EXECUTE FUNCTION inattend_immutable_guard();
-- @batch
CREATE FUNCTION inattend_evidence_guard() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF EXISTS(SELECT 1 FROM payroll_sealed_snapshots WHERE company_id=OLD.company_id AND evidence_snapshot_id=OLD.id) THEN RAISE EXCEPTION 'Sealed snapshots are immutable'; END IF; IF TG_OP='DELETE' THEN RETURN OLD; END IF; RETURN NEW; END $$;
-- @batch
CREATE TRIGGER inattend_evidence_immutable BEFORE UPDATE OR DELETE ON payroll_evidence_snapshots FOR EACH ROW EXECUTE FUNCTION inattend_evidence_guard();
-- @batch
CREATE FUNCTION inattend_arrears_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE row_data jsonb;
BEGIN
 IF TG_OP IN ('UPDATE','DELETE') AND OLD.status IN ('Approved','Rejected') THEN RAISE EXCEPTION 'Decided arrears are immutable'; END IF;
 FOR row_data IN SELECT x FROM (SELECT CASE WHEN TG_OP<>'INSERT' THEN to_jsonb(OLD) END AS x UNION ALL SELECT CASE WHEN TG_OP<>'DELETE' THEN to_jsonb(NEW) END) rows WHERE x IS NOT NULL LOOP
  IF EXISTS(SELECT 1 FROM payroll_reconciliation r WHERE r.company_id=row_data->>'company_id' AND r.draft_id=row_data->>'target_draft_id' AND r.state='Sealed') THEN RAISE EXCEPTION 'Sealed period source is locked'; END IF;
 END LOOP;
 IF TG_OP='DELETE' THEN RETURN OLD; END IF; RETURN NEW;
END $$;
-- @batch
CREATE TRIGGER inattend_arrears_guard BEFORE INSERT OR UPDATE OR DELETE ON payroll_arrears FOR EACH ROW EXECUTE FUNCTION inattend_arrears_guard();
-- @batch
CREATE FUNCTION inattend_arrears_void_insert_guard() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF EXISTS(SELECT 1 FROM payroll_arrears a JOIN payroll_reconciliation r ON r.company_id=a.company_id AND r.draft_id=a.target_draft_id AND r.state='Sealed' WHERE a.company_id=NEW.company_id AND a.id=NEW.arrears_id) THEN RAISE EXCEPTION 'Sealed period source is locked'; END IF; RETURN NEW; END $$;
-- @batch
CREATE TRIGGER inattend_arrears_void_insert BEFORE INSERT ON payroll_arrears_voids FOR EACH ROW EXECUTE FUNCTION inattend_arrears_void_insert_guard();
-- @batch
CREATE TRIGGER inattend_arrears_void_immutable BEFORE UPDATE OR DELETE ON payroll_arrears_voids FOR EACH ROW EXECUTE FUNCTION inattend_immutable_guard();
