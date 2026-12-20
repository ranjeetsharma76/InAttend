-- Option A: RLS-safe bootstrap aggregate counters (PostgreSQL).
-- Dedicated counter/state tables sit outside RLS and are revoked from PUBLIC.
CREATE TABLE IF NOT EXISTS inattend_bootstrap_counters (
  id integer PRIMARY KEY CHECK (id = 1),
  user_count bigint NOT NULL DEFAULT 0 CHECK (user_count >= 0),
  active_system_admin_count bigint NOT NULL DEFAULT 0 CHECK (active_system_admin_count >= 0),
  company_count bigint NOT NULL DEFAULT 0 CHECK (company_count >= 0),
  tenant_count bigint NOT NULL DEFAULT 0 CHECK (tenant_count >= 0),
  setup_lock_count bigint NOT NULL DEFAULT 0 CHECK (setup_lock_count >= 0),
  updated_at varchar(40) NOT NULL
);
-- @batch
CREATE TABLE IF NOT EXISTS inattend_bootstrap_admin_state (
  user_id varchar(64) PRIMARY KEY,
  is_active integer NOT NULL DEFAULT 0 CHECK (is_active IN (0, 1)),
  sysadmin_grant_count bigint NOT NULL DEFAULT 0 CHECK (sysadmin_grant_count >= 0)
);
-- @batch
REVOKE ALL ON TABLE inattend_bootstrap_counters FROM PUBLIC;
REVOKE ALL ON TABLE inattend_bootstrap_admin_state FROM PUBLIC;
-- @batch
DELETE FROM inattend_bootstrap_admin_state;
INSERT INTO inattend_bootstrap_admin_state (user_id, is_active, sysadmin_grant_count)
SELECT
  src.user_id,
  MAX(src.is_active),
  SUM(src.grant_cnt)
FROM (
  SELECT u.id AS user_id, CASE WHEN COALESCE(u.status, 'Active') = 'Active' THEN 1 ELSE 0 END AS is_active, 0::bigint AS grant_cnt
  FROM users u
  UNION ALL
  SELECT r.user_id, 0 AS is_active, 1::bigint AS grant_cnt
  FROM role_assignments r
  WHERE r.role = 'system_admin' AND r.site_id IS NULL
) src
GROUP BY src.user_id
HAVING MAX(src.is_active) = 1 OR SUM(src.grant_cnt) > 0;
-- @batch
DELETE FROM inattend_bootstrap_counters;
INSERT INTO inattend_bootstrap_counters (
  id, user_count, active_system_admin_count, company_count, tenant_count, setup_lock_count, updated_at
)
VALUES (
  1,
  (SELECT COUNT(*) FROM users)::bigint,
  COALESCE((SELECT SUM(CASE WHEN is_active = 1 THEN sysadmin_grant_count ELSE 0 END) FROM inattend_bootstrap_admin_state), 0)::bigint,
  (SELECT COUNT(*) FROM companies)::bigint,
  (SELECT COUNT(*) FROM inattend_tenants)::bigint,
  (SELECT COUNT(*) FROM setup_lock)::bigint,
  to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
);
-- @batch
CREATE OR REPLACE FUNCTION inattend_bc_simple_delta()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  delta bigint := CASE WHEN TG_OP = 'INSERT' THEN 1 WHEN TG_OP = 'DELETE' THEN -1 ELSE 0 END;
BEGIN
  IF delta = 0 THEN RETURN NULL; END IF;
  IF TG_TABLE_NAME = 'companies' THEN
    UPDATE inattend_bootstrap_counters SET company_count = company_count + delta, updated_at = to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') WHERE id = 1;
  ELSIF TG_TABLE_NAME = 'inattend_tenants' THEN
    UPDATE inattend_bootstrap_counters SET tenant_count = tenant_count + delta, updated_at = to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') WHERE id = 1;
  ELSIF TG_TABLE_NAME = 'setup_lock' THEN
    UPDATE inattend_bootstrap_counters SET setup_lock_count = setup_lock_count + delta, updated_at = to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') WHERE id = 1;
  END IF;
  RETURN NULL;
END;
$$;
-- @batch
CREATE OR REPLACE FUNCTION inattend_bc_users_delta()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  u_delta bigint := CASE WHEN TG_OP = 'INSERT' THEN 1 WHEN TG_OP = 'DELETE' THEN -1 ELSE 0 END;
  act int;
BEGIN
  IF TG_OP = 'DELETE' THEN
    UPDATE inattend_bootstrap_admin_state SET is_active = 0 WHERE user_id = OLD.id;
  ELSE
    act := CASE WHEN COALESCE(NEW.status, 'Active') = 'Active' THEN 1 ELSE 0 END;
    INSERT INTO inattend_bootstrap_admin_state (user_id, is_active, sysadmin_grant_count)
    VALUES (NEW.id, act, 0)
    ON CONFLICT (user_id) DO UPDATE SET is_active = EXCLUDED.is_active;
  END IF;
  DELETE FROM inattend_bootstrap_admin_state WHERE is_active = 0 AND sysadmin_grant_count = 0;
  UPDATE inattend_bootstrap_counters
  SET user_count = user_count + u_delta,
      active_system_admin_count = COALESCE((SELECT SUM(CASE WHEN is_active = 1 THEN sysadmin_grant_count ELSE 0 END) FROM inattend_bootstrap_admin_state), 0),
      updated_at = to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
  WHERE id = 1;
  RETURN NULL;
END;
$$;
-- @batch
CREATE OR REPLACE FUNCTION inattend_bc_role_assignments_delta()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF TG_OP IN ('UPDATE', 'DELETE') AND OLD.role = 'system_admin' AND OLD.site_id IS NULL THEN
    UPDATE inattend_bootstrap_admin_state SET sysadmin_grant_count = GREATEST(0, sysadmin_grant_count - 1) WHERE user_id = OLD.user_id;
  END IF;
  IF TG_OP IN ('INSERT', 'UPDATE') AND NEW.role = 'system_admin' AND NEW.site_id IS NULL THEN
    INSERT INTO inattend_bootstrap_admin_state (user_id, is_active, sysadmin_grant_count)
    VALUES (NEW.user_id, 0, 1)
    ON CONFLICT (user_id) DO UPDATE SET sysadmin_grant_count = inattend_bootstrap_admin_state.sysadmin_grant_count + 1;
  END IF;
  DELETE FROM inattend_bootstrap_admin_state WHERE is_active = 0 AND sysadmin_grant_count = 0;
  UPDATE inattend_bootstrap_counters
  SET active_system_admin_count = COALESCE((SELECT SUM(CASE WHEN is_active = 1 THEN sysadmin_grant_count ELSE 0 END) FROM inattend_bootstrap_admin_state), 0),
      updated_at = to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
  WHERE id = 1;
  RETURN NULL;
END;
$$;
-- @batch
REVOKE ALL ON FUNCTION inattend_bc_simple_delta() FROM PUBLIC;
REVOKE ALL ON FUNCTION inattend_bc_users_delta() FROM PUBLIC;
REVOKE ALL ON FUNCTION inattend_bc_role_assignments_delta() FROM PUBLIC;
-- @batch
DROP TRIGGER IF EXISTS tr_inattend_companies_bc ON companies;
CREATE TRIGGER tr_inattend_companies_bc AFTER INSERT OR DELETE ON companies FOR EACH ROW EXECUTE FUNCTION inattend_bc_simple_delta();
DROP TRIGGER IF EXISTS tr_inattend_tenants_bc ON inattend_tenants;
CREATE TRIGGER tr_inattend_tenants_bc AFTER INSERT OR DELETE ON inattend_tenants FOR EACH ROW EXECUTE FUNCTION inattend_bc_simple_delta();
DROP TRIGGER IF EXISTS tr_inattend_setup_lock_bc ON setup_lock;
CREATE TRIGGER tr_inattend_setup_lock_bc AFTER INSERT OR DELETE ON setup_lock FOR EACH ROW EXECUTE FUNCTION inattend_bc_simple_delta();
DROP TRIGGER IF EXISTS tr_inattend_users_bc ON users;
CREATE TRIGGER tr_inattend_users_bc AFTER INSERT OR UPDATE OR DELETE ON users FOR EACH ROW EXECUTE FUNCTION inattend_bc_users_delta();
DROP TRIGGER IF EXISTS tr_inattend_role_assignments_bc ON role_assignments;
CREATE TRIGGER tr_inattend_role_assignments_bc AFTER INSERT OR UPDATE OR DELETE ON role_assignments FOR EACH ROW EXECUTE FUNCTION inattend_bc_role_assignments_delta();
