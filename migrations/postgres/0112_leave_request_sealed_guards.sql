-- Additive source guards. Existing history is preserved; 0068 remains deferred.
CREATE FUNCTION inattend_comp_off_sealed_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE r record;
BEGIN
 FOR r IN SELECT company_id, work_date FROM (SELECT OLD.company_id, OLD.work_date WHERE TG_OP<>'INSERT' UNION ALL SELECT NEW.company_id, NEW.work_date WHERE TG_OP<>'DELETE') x LOOP
  IF r.work_date IS NULL OR r.work_date !~ '^\d{4}-\d{2}-\d{2}$' THEN RAISE EXCEPTION 'Sealed period source is locked or request date is invalid'; END IF;
  BEGIN IF to_char(r.work_date::date,'YYYY-MM-DD')<>r.work_date THEN RAISE EXCEPTION 'invalid date'; END IF;
  EXCEPTION WHEN OTHERS THEN RAISE EXCEPTION 'Sealed period source is locked or request date is invalid'; END;
  IF EXISTS(SELECT 1 FROM payroll_period_drafts d JOIN payroll_reconciliation p ON p.company_id=d.company_id AND p.draft_id=d.id WHERE d.company_id=r.company_id AND d.period=left(r.work_date,7) AND p.state='Sealed') THEN RAISE EXCEPTION 'Sealed period source is locked'; END IF;
 END LOOP;
 IF TG_OP='DELETE' THEN RETURN OLD; END IF; RETURN NEW;
END $$;
-- @batch
CREATE TRIGGER inattend_comp_off_sealed_guard BEFORE INSERT OR UPDATE OR DELETE ON comp_off_requests FOR EACH ROW EXECUTE FUNCTION inattend_comp_off_sealed_guard();
-- @batch
CREATE FUNCTION inattend_encashment_sealed_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE r record;
BEGIN
 FOR r IN SELECT company_id, period FROM (SELECT OLD.company_id, OLD.period WHERE TG_OP<>'INSERT' UNION ALL SELECT NEW.company_id, NEW.period WHERE TG_OP<>'DELETE') x LOOP
  IF r.period IS NULL OR r.period !~ '^\d{4}-(0[1-9]|1[0-2])$' THEN RAISE EXCEPTION 'Sealed period source is locked or request period is invalid'; END IF;
  IF EXISTS(SELECT 1 FROM payroll_period_drafts d JOIN payroll_reconciliation p ON p.company_id=d.company_id AND p.draft_id=d.id WHERE d.company_id=r.company_id AND d.period=r.period AND p.state='Sealed') THEN RAISE EXCEPTION 'Sealed period source is locked'; END IF;
 END LOOP;
 IF TG_OP='DELETE' THEN RETURN OLD; END IF; RETURN NEW;
END $$;
-- @batch
CREATE TRIGGER inattend_encashment_sealed_guard BEFORE INSERT OR UPDATE OR DELETE ON leave_encashment_requests FOR EACH ROW EXECUTE FUNCTION inattend_encashment_sealed_guard();
