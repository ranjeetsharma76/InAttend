# SQL Server Architecture Remediation Plan (Remaining Blockers)

This document captures the concrete technical design for the remaining architectural items required before lifting SQL Server workflow gates or enabling application-wide RLS.

> **Standing constraints:** Migration `0068` remains deferred. Hindi remains out of scope. No `DENY ... TO public` in `0071`, `0073`, or `0080` is weakened.

---

## 1. Migration `0079` bootstrap-vs-RLS coexistence design

### Why `0079` is incompatible with RLS on bootstrap tables
In SQL Server, `WITH EXECUTE AS OWNER` satisfies object-level permissions and `VIEW DEFINITION`, **but does not bypass an enabled `SECURITY POLICY` `FILTER PREDICATE`**. If a `FILTER PREDICATE` is enabled on `dbo.users`, `dbo.role_assignments`, `dbo.companies`, `dbo.inattend_tenants`, or `dbo.setup_lock`, a count executed by `dbo.inattend_bootstrap_setup_state` without matching `SESSION_CONTEXT` would silently return `0` and falsely advertise an empty installation. Migration `0079` therefore checks `sys.security_predicates` and **fails closed** whenever any enabled policy targets those five tables.

### Approved options (operator must select one before enabling RLS on those 5 tables)

| Option | Design | Trade-offs |
|---|---|---|
| **A. Dedicated counter table (recommended for zero-exemption RLS)** | Add a single-row aggregate table `dbo.inattend_bootstrap_counters` (`id=1`, `user_count`, `active_system_admin_count`, `has_companies`, `has_tenants`, `has_setup_lock`) kept in sync by `AFTER INSERT, UPDATE, DELETE` triggers on the 5 tables, with **no RLS policy** and `DENY ... TO public`. Point `dbo.inattend_bootstrap_setup_state` at it. | Strongest isolation (zero RLS exemptions on identity tables); requires trigger overhead and a one-time backfill + reconciliation check. |
| **B. Dedicated bootstrap-principal predicate exemption** | Update the RLS inline TVF on those 5 tables to return `1` only when `DATABASE_PRINCIPAL_ID() = DATABASE_PRINCIPAL_ID(N'inattend_bootstrap_owner')` (a login-less owner user with **no** application runtime login mapped to it), and keep `inattend_bootstrap_setup_state` returning aggregate counts only. | Simpler DDL; weaker than Option A if a future DBA maps a login to that owner principal or grants broad `IMPERSONATE`. |

**Selected & implemented: Option A (Migration `0084_bootstrap_counters`).**
- [0084_bootstrap_counters.sql](file:///C:/InAttend/migrations/mssql/0084_bootstrap_counters.sql) (paired with PostgreSQL [0084_bootstrap_counters.sql](file:///C:/InAttend/migrations/postgres/0084_bootstrap_counters.sql)) creates `inattend_bootstrap_counters` and `inattend_bootstrap_admin_state` outside RLS (revoked from `public`, zero grants to runtime/bootstrap logins).
- **SQL Server trigger security model:** Triggers execute as the **caller** (so `USER_NAME()` and `SESSION_CONTEXT` match the caller's exact RLS predicate!) and are **digitally signed by a login-less database certificate user (`inattend_bc_signer`)** whose private key is dropped immediately after signing (`pvt_key_encryption_type = 'NA'`). All 5 triggers capture `@@ROWCOUNT` on entry and **abort with `THROW 51000`** if RLS hides any mutated row from `inserted`/`deleted`, preventing silent drift.
- Upgrades `dbo.inattend_bootstrap_setup_state` via `ALTER PROCEDURE` (preserving existing `EXECUTE` grants). Fails closed if any RLS policy targets the counter tables themselves (`enabled_rls_policies > 0`), while `source_rls_policies` reports active RLS policies protecting the 5 source tables.
- Includes `dbo.inattend_bootstrap_counters_reconcile` (`WITH EXECUTE AS OWNER`, `REVOKE EXECUTE ... FROM public`), which refuses to run (`51000`) while any enabled RLS policy targets the 5 source tables.

---

## 2. Migrations `0073` / `0080` operator & audit access (`0083`)

Because SQL Server `DENY ... TO public` overrides ordinary `GRANT`s **and** `db_owner` membership (confirmed live in Phase 3), ordinary read-only audit/operator logins cannot query `inattend_tenants`, `inattend_company_tenants`, `tenant_module_flags_v2`, `module_flag_cutover_checkpoints`, or `module_flag_cutover_events` directly.

**Implemented foundation (Migration `0083`):**
- [0083_audit_and_operator_procs.sql](file:///C:/InAttend/migrations/mssql/0083_audit_and_operator_procs.sql) (paired with PostgreSQL `SECURITY DEFINER` functions in [migrations/postgres/0083_audit_and_operator_procs.sql](file:///C:/InAttend/migrations/postgres/0083_audit_and_operator_procs.sql)):
  - `dbo.inattend_audit_tenant_registry_summary` (`WITH EXECUTE AS OWNER`): aggregate counts only (`total_tenants`, `active_tenants`, `non_active_tenants`, `company_mappings`, `unmapped_companies`). Zero PII, zero mutations.
  - `dbo.inattend_audit_flag_staging_summary` (`WITH EXECUTE AS OWNER`): aggregate counts only (`staged_flag_rows`, `checkpoint_count`, `cutover_events`, `rollback_events`).
  - Both execute `REVOKE EXECUTE ... FROM public;` and issue **no automatic `GRANT`**.
- **Reviewed operator grant template (apply only after target DB approval):**
  ```sql
  -- Replace <audit_role> with the provisioned, login-backed read-only audit role.
  GRANT EXECUTE ON OBJECT::dbo.inattend_audit_tenant_registry_summary TO [<audit_role>];
  GRANT EXECUTE ON OBJECT::dbo.inattend_audit_flag_staging_summary TO [<audit_role>];
  ```
- **Future module-flags v2 cutover procedure (not yet built):** Must be implemented as a separate `WITH EXECUTE AS OWNER` stored procedure owned by `dbo`, validating caller role membership, `maintenanceConfirmed`, checkpoint hash/version, and audit-event write inside one atomic transaction — never by weakening `0080`'s `DENY ... TO public`.

---

## 3. Complete 39-table `DELETE FROM` remediation inventory

Global `DELETE` revocation remains blocked until these 39 tables are refactored or isolated behind maintenance/cleanup procedures. Grouping by risk tier:

| Tier | Tables | Count | Recommended Strategy |
|---|---|---|---|
| **1. Ephemeral auth / token cleanup** | `sessions`, `password_reset_tokens`, `user_mfa`, `device_credentials` | 4 | **DONE on `mssql` (`0088`+`0089`+`0090`, live-verified 2026-12-19).** All 4 tables run via company-scoped `WITH EXECUTE AS OWNER` procs with `REVOKE EXECUTE ... FROM public` and zero runtime `DELETE`. |
| **2. Import batch rollback** | `attendance_daily`, `employees`, `employments`, `employee_assignments`, `historical_payroll_summaries`, `ot_od_records`, `person_relationships`, `preboarding_items`, `punches`, `reporting_lines` | 10 | Only `batchImportRoutes.js` rollback deletes these. Gate rollback behind a dedicated soft-void (`import_batch_status = 'ROLLED_BACK'` + `is_active = 0`) or an explicit maintenance-only proc; **never** grant runtime `DELETE` on `employees` or `punches`. |
| **3. Roster / bulk shift slicing** | `employee_shift_assignments`, `shift_rosters` | 2 | **Blocked on deferred `0068`:** `shift_rosters` holds a legacy `UNIQUE(company_id, employee_id, shift_date)` constraint that prevents soft-cancelling and re-inserting the same employee/date slot in `bulkShiftRoutes.js`. Do not replace hard deletes here until `0068` is un-deferred and approved. |
| **4. Mutable config / master / rule records** | `alert_channels`, `alert_rules`, `company_announcements`, `company_assets`, `company_ip_allowlist`, `device_employee_mappings`, `external_code_mappings`, `import_mapping_profiles`, `integration_connections`, `leave_holidays`, `leave_types`, `org_masters`, `payroll_export_templates`, `pt_state_slabs`, `role_assignments`, `salary_components`, `salary_templates`, `shift_masters`, `site_time_zones`, `sites`, `user_role_grants` | 21 | **DONE on `mssql` (`0091`+`0092`+`0094`, live-verified 2026-12-19).** All 21 tables (plus `reporting_lines`) run via company/tenant-scoped cert-signed `EXECUTE AS CALLER` procs (`inattend_zdel_cert` / `inattend_cfgdel_cert`). |
| **5. Append/log rows with cleanup deletes** | `alert_deliveries`, `asset_events` | 2 | **DONE on `mssql` (`0091`+`0092`, live-verified 2026-12-19).** Both run via company-scoped cert-signed `EXECUTE AS CALLER` procs (`inattend_delete_alert_deliveries`, `inattend_delete_asset_events`). |

**Total: 39 distinct tables.** None of these destructive semantics were changed automatically in this pass to avoid unapproved schema/API breaking changes.

---

## 4. `external_code_mappings` parity (`0082`) & `inattend_local_day` removal

- **Migration `0082`** ([0082_external_code_mappings_indexes.sql](file:///C:/InAttend/migrations/mssql/0082_external_code_mappings_indexes.sql) + Postgres pair) closes the runner parity gap between `server/database.js` and `migrations/mssql/0061_batch4_sftp_code_mappings_exports.sql`.
- **Portable site-local day helpers** (`loadLocalDayMap`, `localDayExpr` in [site-scope.js](file:///C:/InAttend/server/site-scope.js)) removed all runtime `inattend_local_day` SQL calls from [app.js](file:///C:/InAttend/server/app.js#L242), [leave-balances.js](file:///C:/InAttend/server/leave-balances.js#L118), and [directoryRoutes.js](file:///C:/InAttend/server/modules/directory/directoryRoutes.js#L24-L52). `GET /api/punches` now also uses portable JS `assertEmployeeSiteInstant` filtering on non-SQLite providers. The only remaining `inattend_local_day` SQL strings are SQLite-only (`sealedTimeMatch` for SQLite triggers and `siteInstantPredicate` guarded by `db.provider === 'sqlite'`).

---

## 5. Step 2 full v86 RLS inventory & policy generator (2026-12-19)

Verified live on a disposable SQL Server 2022 `v86` database (`13/13 PASS`, 0 leftovers):

- **Total `dbo` user tables:** **147**
  - **131** `company_id NOT NULL` (`NVARCHAR(64)`, 0 non-standard types) → covered by `dbo.inattend_company_rls_policy` (`FILTER` + `AFTER INSERT` / `AFTER UPDATE` / `BEFORE UPDATE` / `BEFORE DELETE` = 655 predicates).
  - **4** active nullable `company_id` + `tenant_id` (`external_code_mappings`, `integration_connections`, `module_flag_audit`, `tenant_module_flags`) → covered by `dbo.inattend_nullable_company_rls_policy` via `dbo.inattend_tenant_or_company_authorized` (`FILTER` + `AFTER INSERT` / `AFTER UPDATE` = 12 predicates).
  - **7** excluded (protected by `0071`/`0073`/`0080` `DENY ... TO public` or `0084` bootstrap counter design): `inattend_company_principal_grants`, `inattend_company_tenants`, `tenant_module_flags_v2`, `module_flag_cutover_checkpoints`, `module_flag_cutover_events`, `inattend_bootstrap_counters`, `inattend_bootstrap_admin_state`. Putting RLS on `inattend_company_principal_grants` or `inattend_company_tenants` would recurse inside the predicate function.
  - **5** unkeyed tables needing separate review: `companies` (keyed by `id`, not `company_id`), `inattend_tenants` (`0073` `DENY`), `schema_migrations`, `setup_lock`, and **`sessions`** (**high-risk gap:** `sessions` has `(token_hash, user_id, expires_at)` with no `company_id` column — must be isolated behind auth/revocation procs or gain `company_id` before shared multi-tenant runtime access).
- **Review-only generator:** [generate-mssql-rls-policy.mjs](file:///C:/InAttend/scripts/generate-mssql-rls-policy.mjs) emits `STATE = OFF` T-SQL (`667` predicates across `135` tables) without modifying the database.
- **Collation-safe pooled scope binding:** [db-tenant-scope.js](file:///C:/InAttend/server/db-tenant-scope.js#L61-L64) now compares `LOWER(@cur)<>LOWER(@companyId)` and binds lowercase UUIDs so reused pooled connections never fail on `_CS_` collations.
- **Reconciliation audit gap:** `inspectTenantDataReadiness` ([tenantDataReadiness.js](file:///C:/InAttend/server/modules/attendance/tenantDataReadiness.js)) currently fails with `permission was denied` even under `db_owner` on SQL Server `v86` because `0073`/`0080` `DENY ... TO public` blocks direct reads. Do **not** weaken `0073`/`0080`; add a reviewed `EXECUTE AS OWNER` audit procedure (extending `0083`) or run reconciliation through the owning maintenance principal.
- **Pre-auth discovery vs RLS finding (Step 3 live discovery, 2026-12-19):** Enabling `FILTER` RLS on `dbo.users` and `dbo.role_assignments` silently filters `bootLogin`'s direct column reads in `/api/login` (`discover(db, 'login', [uname])`) to `0` rows, causing `401 Invalid username or password.` for all users. Keep `users` and `role_assignments` outside `FILTER` RLS until `login`, `roleCompanies`, and `session` discovery are moved behind narrow `EXECUTE AS OWNER` procs (alongside fixing `sessions`'s missing `company_id`).

---

## 6. Step 4 exact-decimal arithmetic & 15,000-employee SQL Server 2022 load test (2026-12-19)

### Exact-decimal arithmetic
- Added zero-dependency `BigInt` scaled-integer helper [exactDecimal.js](file:///C:/InAttend/shared/finance/exactDecimal.js) (`round2Exact`, `round0Exact`, `addExact`, `subExact`, `mulExact`, `percentOfExact` — half-away-from-zero, eliminates `-0`, fixes `1.005 → 1.01`, `2.675 → 2.68`, `35.855 → 35.86`, `0.1 + 0.2 → 0.3`, 120×`0.1 → 12`).
- Wired into [salary-payroll.js](file:///C:/InAttend/server/salary-payroll.js#L15-L22) and [leave-balances.js](file:///C:/InAttend/server/leave-balances.js); regression-tested in [exact-decimal.test.js](file:///C:/InAttend/tests/exact-decimal.test.js).

### 15,000-employee / 630,000-punch SQL Server 2022 benchmark (active 133-table RLS, zero `DELETE`, 0 leftovers)
- **Set-based seed:** `15,000` employees + `630,000` punches (`2026-11`, 21 weekdays × 2 punches) in **`18,788 ms`** (with `inattend_punch_sealed` bypassed for fixture loading when 0 `Sealed` rows existed, re-enabled before benchmark).
- **Real production bottleneck found — `0069` `inattend_punch_sealed` scalar-UDF trigger:** `1,000`-punch bulk insert took **`948 ms`** (extrapolated **`~597 s`** for 630k) even with **0** `'Sealed'` periods. Add a `state = 'Sealed'` existence short-circuit in a new migration (do not modify applied `0069`).
- **Directory (3 concurrent, 15k employees, wall `906 ms`):**
  - `page=1&pageSize=100`: `216 ms` (`total=15000, rows=100`)
  - `page=100&pageSize=100`: `511 ms` (`total=15000, rows=100`)
  - `q=Load%20Person%2015000`: `905 ms` (`total=1, rows=1`)
- **Heatmap (4 concurrent, 630k punches, wall `27,493 ms`):**
  - `page=1&pageSize=100`: `908 ms` (`total=15000, rows=100`)
  - `page=100&pageSize=100`: `816 ms` (`total=15000, rows=100`)
  - `q=Load%20Person%2015000`: `10,220 ms` (`total=1, rows=1`) — candidate for pushing `q` filter before punch load.
  - `exceptionsOnly=1`: `27,492 ms` (`total=0, rows=0`) — scans full month across 15k employees.
- **SQL Server missing-index DMV (`sys.dm_db_missing_index_details`):**
  - `dbo.employments`: **`100%` impact** on `(company_id, employee_id, start_date, end_date)`
  - `dbo.employments`: **`96%` impact** on `(company_id, employee_id)`
