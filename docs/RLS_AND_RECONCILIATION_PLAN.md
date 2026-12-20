# RLS, Least-Privilege Roles, and Tenant Reconciliation Plan

Status: **design blueprint — NOT activated in any database**. No broad RLS policies, `DELETE` revocations, or tenant-keyed data rewrites are enabled by this document.

## 1. Three-role database privilege model (PostgreSQL & SQL Server)

| Role | Purpose | DDL / Policy Changes | RLS Bypass | `DELETE` | Tables |
|---|---|---|---|---|---|
| `inattend_migrator` | Runs `node scripts/migrate-database.js` out-of-band | Allowed | Owner / migrator only | Allowed (migration only) | Full schema |
| `inattend_bootstrap` | Pre-auth discovery, initial `/api/setup`, expired-session pruning, scheduler ID discovery | Denied | No blanket bypass — narrow SECURITY DEFINER / views or explicit read-only grants | `sessions` only (expired prune) | Read-only discovery columns on `users`, `employee_accounts`, `employees`, `sessions`, `role_assignments`, `device_credentials`, `password_reset_tokens`, `companies`, `digest_configs`, `alert_scheduler_config`, `integration_connections`, `inattend_company_tenants`, `inattend_tenants`; `setup_lock` on setup only |
| `inattend_company_<slug>` (one per company UUID) | Authenticated company request work, scoped device ingestion, scoped scheduler jobs | Denied | Denied (`NOBYPASSRLS` on PG; no `CONTROL`/owner on MSSQL) | Denied after hard-delete replacement | `SELECT`, `INSERT`, `UPDATE` only; `EXECUTE` on `inattend_company_scope_authorized`, `inattend_tenant_scope_authorized`, `inattend_resolved_tenant`; `SELECT` on `schema_migrations` |

> **Important SQL Server blocker**: Migration `0073_trusted_tenant_membership.sql` issues `DENY SELECT, INSERT, UPDATE, DELETE ON dbo.inattend_tenants` and `dbo.inattend_company_tenants TO public`. On SQL Server, `DENY` overrides direct `GRANT`s to ordinary database users. The read-only audit runner (`scripts/inspect-tenant-data.js`) therefore needs a separately reviewed `EXECUTE AS OWNER` audit view/procedure (never weakening the `public` denial and never granting runtime access).

## 2. Paired RLS policy templates (staged — do not enable yet)

`DB_PROVIDER=<postgres|mssql> INATTEND_RUNTIME_AUDIT_DATABASE_URL=<runtime-url> node scripts/inspect-runtime-isolation.js --strict` performs a read-only inventory of direct `company_id` tables, enabled policy metadata and effective DELETE permissions. SQL Server requires database-wide `VIEW DEFINITION` for catalog visibility. The command deliberately cannot certify readiness: it does not validate predicate logic, indirect/shared tables, complete visibility, every DDL privilege or cross-tenant behavior; `--strict` continues to fail until those independent checks exist. Use a disposable or explicitly approved audit identity, and never grant metadata permissions solely to conceal a failed check.

Always bind predicates to **trusted database identities** (`session_user` on PostgreSQL, `USER_NAME()` on SQL Server) joined to `inattend_company_principal_grants` — never to `current_setting` or `SESSION_CONTEXT` alone.

### Category A — Direct `company_id` tables (124 tables)

PostgreSQL:
```sql
ALTER TABLE public.<table_name> ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.<table_name> FORCE ROW LEVEL SECURITY;

CREATE POLICY <table_name>_company_isolation ON public.<table_name>
  USING (public.inattend_company_scope_authorized(company_id))
  WITH CHECK (public.inattend_company_scope_authorized(company_id));
```

SQL Server:
```sql
CREATE SECURITY POLICY security.<table_name>_company_rls
  ADD FILTER PREDICATE dbo.inattend_company_scope_authorized(company_id) ON dbo.<table_name>,
  ADD BLOCK  PREDICATE dbo.inattend_company_scope_authorized(company_id) ON dbo.<table_name> AFTER INSERT,
  ADD BLOCK  PREDICATE dbo.inattend_company_scope_authorized(company_id) ON dbo.<table_name> AFTER UPDATE,
  ADD BLOCK  PREDICATE dbo.inattend_company_scope_authorized(company_id) ON dbo.<table_name> BEFORE UPDATE,
  ADD BLOCK  PREDICATE dbo.inattend_company_scope_authorized(company_id) ON dbo.<table_name> BEFORE DELETE
  WITH (STATE = ON);
```

### Category B — Tenant-keyed tables with optional shared rows (`company_id IS NULL`)

Tables: `tenant_module_flags`, `external_code_mappings`, `integration_connections`, `module_flag_audit`.

PostgreSQL (read own-company + shared tenant rows; write own-company only for standard company roles):
```sql
ALTER TABLE public.<table_name> ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.<table_name> FORCE ROW LEVEL SECURITY;

CREATE POLICY <table_name>_tenant_read ON public.<table_name>
  FOR SELECT USING (
    public.inattend_tenant_scope_authorized(tenant_id)
    AND (company_id IS NULL OR public.inattend_company_scope_authorized(company_id))
  );

CREATE POLICY <table_name>_company_write ON public.<table_name>
  FOR INSERT WITH CHECK (
    public.inattend_tenant_scope_authorized(tenant_id)
    AND company_id IS NOT NULL
    AND public.inattend_company_scope_authorized(company_id)
  );
```
Tenant-wide writes (`company_id IS NULL`) require a separately approved tenant-admin workflow or atomic cross-company procedure.

SQL Server:
```sql
-- Read predicate allows shared (company_id IS NULL) rows in the caller's active tenant
-- and own-company rows; write BLOCK predicates additionally require company_id = scoped company
-- unless executed via an explicitly authorized tenant-admin boundary.
```

### Category C — Strict tenant + company tables (both `tenant_id` and `company_id` NOT NULL)

Tables: `onboarding_progress`, `digest_configs`, `digest_delivery_logs`, `sealed_export_runs`, `bulk_shift_change_batches`, `custom_field_definitions`, `integration_sync_runs`.

Require **both** `inattend_company_scope_authorized(company_id)` and `inattend_tenant_scope_authorized(tenant_id)` on reads and writes.

### Category D — Indirect & system tables (5 tables without `company_id`/`tenant_id`)

- `companies`: scope by `id` via `inattend_company_scope_authorized(id)` (company switcher queries each authorized company sequentially through its own principal).
- `sessions`: no direct `company_id`; guard via `EXISTS (SELECT 1 FROM users u WHERE u.id = sessions.user_id AND inattend_company_scope_authorized(u.company_id))` — or add nullable-backfilled `company_id` in an additive migration prior to enabling RLS for better index performance.
- `inattend_tenants`, `inattend_company_tenants`, `inattend_company_principal_grants`: admin/migrator write only; runtime principals execute only `SECURITY DEFINER` / `WITH SCHEMABINDING` predicates.
- `schema_migrations`: `SELECT` only for startup verification; no write access for runtime.
- `setup_lock`: bootstrap/migrator only; no runtime access.

## 3. Remaining shared / bootstrap database paths (do NOT break by blind RLS)

`INATTEND_BOOTSTRAP_DATABASE_URL` routes fixed discovery operations (session, logout, login, recovery, reset token, device credentials, reporting-role companies, maintenance, alert and digest scheduler candidates, SFTP candidates and their tenant memberships, plus startup account and active-administrator counts) through a separate PostgreSQL or SQL Server login on the same database. It is mandatory when trusted tenant routing is enabled. Migration 0076 adds a read-only membership function restricted to active tenants and a matching enabled tenant-wide SFTP connection; access is not granted to PUBLIC. Grant PostgreSQL EXECUTE or SQL Server SELECT on that function explicitly to the approved bootstrap principal. Password hashes are fetched through the company-scoped connection. The bootstrap login must differ from the main and company logins. A failed or denied discovery does not fall back to the main connection. Operators must provision and verify its read-only grants; the application does not do so.

Email recovery additionally needs `users(id, company_id, status)`, `employee_accounts(user_id, company_id, employee_id)` and `employees(id, company_id, email)` for the fixed lookup. These are proposed read-only column requirements, not grants applied by the application; email is sensitive, so a narrowly scoped database-owned lookup should be evaluated before provisioning. The lookup returns only user and company IDs and enforces both company joins.

**Network startup blocker:** PostgreSQL and SQL Server bootstrap counts now fail closed, including when the bootstrap and main connections would return matching counts. Neither matching nor differing restricted results proves complete visibility. A database-owned, narrowly accessible authoritative count mechanism and independent verification under the actual RLS identities are required before network startup and `/api/status` can work. No such mechanism or grant is installed by this change. SQLite bootstrap counts remain available. Setup writes, pre-auth branding and other paths remain on the main connection, so this is not a complete bootstrap boundary or approval to enable RLS. PostgreSQL function execution remains unverified on a live server.

1. `server/index.js`: startup migration verification, admin-count guard, optional non-production preview seed check.
2. `server/app.js`: `/api/health` (`SELECT 1`), `/api/status` (user count + pre-auth primary branding), `/api/setup` (first-run bootstrap), `auth` middleware session-candidate lookup (`users.id, users.company_id`), `/api/login` username lookup, `/api/forgot-password` username/email discovery. After discovery, login, session recheck and recovery bind the principal-resolved tenant. Expired-session cleanup now discovers company IDs through bootstrap and executes each company's cleanup using its scoped principal; DELETE permission or a narrow maintenance procedure is still needed.
3. `server/auth-session-scope.js`: `/api/logout` token-hash to `(user_id, company_id)` discovery still requires a narrowly privileged bootstrap identity. Its subsequent write now resolves and binds the trusted tenant when trusted routing is enabled.
4. `server/access.js`: `SELECT DISTINCT company_id FROM role_assignments WHERE user_id=?` discovery before re-reading grants in each company scope.
5. `server/device-events.js`: device credential token-hash to `(device_id, company_id)` discovery still needs a narrowly privileged bootstrap identity. The credential recheck, heartbeat and ingestion transactions now bind the principal-resolved tenant when trusted routing is enabled.
6. `server/bulk-imports-backups.js`: `/api/reset-password` token-hash discovery reads only reset-token ID, company ID and user ID; expiry, status and username are checked inside the trusted company transaction. The discovery lookup still requires a narrowly privileged bootstrap identity, and its reset transaction resolves and binds the tenant when trusted routing is enabled.
7. `server/organization.js`: `POST /api/org/companies` (already fails closed when `INATTEND_TRUSTED_TENANT_ROUTING=1`).
8. Background schedulers (ID discovery only; all work is scoped via `scheduledCompanyDb`):
   - `server/scheduler.js` (`SELECT id, name FROM companies`)
   - `server/analytics-alerts.js` (`SELECT company_id FROM alert_scheduler_config ...`)
   - `server/modules/digest/configRoutes.js` (`digest_configs` email candidates)
   - `server/modules/digest/whatsappRoutes.js` (`digest_configs` WhatsApp candidates)
   - `server/modules/integrations/sftpSyncEngine.js` (`integration_connections` candidates + active tenant member discovery for tenant-wide connections)
9. Standalone seed/demo CLI scripts (`add-demo-*`, `clean-preview-names.js`, `seed-demo.js`, `seed-realistic.js`).

## 4. Hard-delete blockers before revoking `DELETE`

39 distinct tables currently receive `DELETE FROM` statements in `server/`:

- **Protected / historical / audit-adjacent (replace first)**: `alert_deliveries`, `asset_events`, `attendance_daily`, `employee_assignments`, `employee_shift_assignments`, `employees`, `employments`, `historical_payroll_summaries`, `ot_od_records`, `person_relationships`, `preboarding_items`, `punches`, `reporting_lines`, `shift_rosters`, `site_time_zones` (primarily `batchImportRoutes.js` rollback and `bulkShiftRoutes.js`).
- **Configuration / master data (replace with archive/inactive status)**: `alert_channels`, `alert_rules`, `company_announcements`, `company_assets`, `company_ip_allowlist`, `external_code_mappings`, `import_mapping_profiles`, `integration_connections`, `leave_holidays`, `leave_types`, `org_masters`, `payroll_export_templates`, `pt_state_slabs`, `salary_components`, `salary_templates`, `shift_masters`, `sites`.
- **Credential / session / access lifecycle (move to explicit revoked_at/disabled_at columns or narrow maintenance proc)**: `device_credentials`, `device_employee_mappings`, `password_reset_tokens`, `role_assignments`, `sessions`, `user_mfa`, `user_role_grants`.

## 5. Safe tenant data reconciliation procedure

Migration 0077 adds `tenant_module_flags_v2` with a foreign key to the tenant registry and a composite foreign key ensuring each company override belongs to its tenant. It preserves the legacy table and copies no rows. The application still reads and writes the legacy table: backfill, collision handling, audit preservation, application cutover, restricted grants and rollback testing are outstanding. An active-tenant check is still required at the service/policy layer. SQLite and SQL Server constraint checks have run; PostgreSQL live verification remains pending.

The preview-only `scripts/backfill-preview-module-flags.js` provides a dry run by default. With `INATTEND_PREVIEW=1`, an explicit `SQLITE_PATH`, `--apply --actor <id> --reason <short-reason>`, it atomically copies non-conflicting rows using already approved active company memberships and records audit events. It blocks any company lacking an active mapping, historical module audit entries requiring tenant remapping, shared defaults for multi-company tenants (which might otherwise expand entitlements), duplicate defaults and mismatched staged rows, preserves all legacy rows, and is idempotent. Tests compare effective flags for a single-company fixture and exercise transaction failure rollback; this is not a post-cutover rollback, an authenticated production migration, or a PostgreSQL/SQL Server backfill. Do not cut over until concurrent writes, complete audit history, policy grants and post-cutover rollback are designed and verified.

`scripts/backfill-network-module-flags.js` now supports a locked SQL Server backfill using a separately provisioned migration identity, explicit maintenance mode, actor and reason. It takes table locks across the source, target and ownership data; it preserves legacy rows and writes audit entries atomically. A disposable SQL Server test covers populated backfill, injected audit failure rollback, stale-source rejection and idempotence. The process does not switch application reads or prevent later legacy writes after the transaction: keep the application quiesced until a separately verified cutover, and recheck parity. PostgreSQL planning is staged but writes remain blocked until live PostgreSQL execution is verified. Complete visibility under RLS and SQL Server registry permissions must be verified for the migration identity; ordinary runtime identities are not suitable.

Migration 0078 adds immutable checkpoint and rollback-event tables. The preview-only `scripts/preview-flags-checkpoint.js` can create a checkpoint after a complete SQLite backfill, then reconcile versioned v2 changes back to the legacy table without deleting records. It refuses changed legacy data, changed memberships, deleted staged rows, unversioned changes, multi-company tenant rollback and audit history needing tenant remapping; each restored flag gets an audit entry in the same transaction. Stop the preview before running this operator tool and restart it afterward to clear cached module settings. The application does not yet switch to v2, this is not a production rollback workflow, and production backfill, live PostgreSQL verification, authenticated operators and application-wide RLS remain outstanding.

SQL Server checkpoint and rollback transaction helpers now take exclusive maintenance locks and reject rollback unless a cutover event exists. A disposable SQL Server test uses a **test-only simulated event**, applies a versioned staged edit, verifies restoration and audit, and checks that an injected audit failure rolls the entire operation back. There is no application cutover, authenticated production operator flow or verified real cutover event yet; the helpers are not a production-ready rollback. PostgreSQL checkpoint and rollback writes remain disabled pending live verification.

1. **Read-only audit**: Run `DB_PROVIDER=<pg|mssql> INATTEND_TENANT_AUDIT_DATABASE_URL=<audit-url> node scripts/inspect-tenant-data.js --strict`.
   - Checks all 12 non-registry tenant-keyed tables (`tenant_module_flags`, `tenant_module_flags_v2`, `onboarding_progress`, `digest_configs`, `digest_delivery_logs`, `integration_connections`, `external_code_mappings`, `sealed_export_runs`, `bulk_shift_change_batches`, `custom_field_definitions`, `integration_sync_runs`, `module_flag_audit`).
   - Fails closed (exit code `2`) if any shared row, missing or blank tenant ID, orphan company reference, unregistered/suspended membership, legacy-company-only `tenant_id`, mismatch, company unique-key collision, shared unique-key collision, or FK blocker (`fk_tmf_tenant -> companies(id)`) exists. Results cover only rows visible to the audit identity; complete visibility must be independently verified.
2. **Explicit ownership approval**: An operator assigns each company UUID to an `inattend_tenants.id` with recorded `approved_by` and `approved_at`. **Never** infer which companies belong to the same tenant automatically.
3. **Resolve collisions & FK constraint**:
   - Design explicit merge/archive rules for colliding `tenant_module_flags` and `external_code_mappings` defaults (`company_id IS NULL`) and company-owned keys (`onboarding_progress`, `digest_configs`, `digest_delivery_logs`, `custom_field_definitions`).
   - Add an additive paired migration to transition `tenant_module_flags.fk_tmf_tenant` from `companies(id)` to `inattend_tenants(id)` **only after** all rows match active registry entries.
4. **Backfill with audit & rollback snapshot**:
   - Snapshot affected primary keys and prior `tenant_id` values into an immutable backup table inside a change window.
   - Update rows in explicit batches keyed by approved mapping; re-run `inspect-tenant-data.js --strict` and confirm `dataChecksClean: true`, zero data and schema blockers, and independently verify every item in `notChecked`. The strict command fails while unchecked items remain. `dataChecksClean: true` alone is not authorization to cut over routing or enable RLS.
   - Rollback restores prior `tenant_id` values from the snapshot table before re-enabling legacy routing.
5. **Cutover & RLS activation**:
   - Enable `INATTEND_TRUSTED_TENANT_ROUTING=1` and per-company `INATTEND_COMPANY_DB_URLS` first (without RLS) and verify live traffic.
   - Enable paired RLS policies incrementally per table category only after live PostgreSQL and SQL Server runtime tests pass with restricted principals.
