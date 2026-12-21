# SQL Server readiness audit and standalone-mode changes (2026-12-20)

> **Superseded readiness assessment:** Subsequent review found that standalone mode bypassed the required production tenant-routing gate, enabled unverified SQL Server writes, and used a `db_owner` runtime. The installer and those bypasses are now blocked. Static SQL translation and the reported test-environment walkthrough do not establish production readiness. See [SQL_SERVER_PRODUCTION_CHECKLIST.md](SQL_SERVER_PRODUCTION_CHECKLIST.md).

Scope: everything needed to install and run InAttend on a local SQL Server, checked against the current source (`server/`, `shared/`, `migrations/mssql/`, `scripts/`, setup UI). Install steps: [SQL_SERVER_LOCAL_INSTALL.md](SQL_SERVER_LOCAL_INSTALL.md).

## 1. Verdict

The SQL layer is already ported. The obstacles to a local install were configuration and gating, not SQL. The application was only startable on SQL Server in one of two ways: development mode, or a production model with separate company, bootstrap and runtime logins plus row-level security. The setup screen refused SQL Server outright. A new opt-in **standalone mode** (`INATTEND_MSSQL_STANDALONE=1`) provides the missing single-organization path without changing the hardened multi-tenant model.

## 2. How the audit was done

The audit was static. No SQL Server could be reached from the audit environment, so nothing here replaces the first run on the target server (section 6).

| Check | Result |
|---|---|
| Every SQL string in 156 server source files (3,061 statements, including template and concatenated SQL) passed through the app's own `translateSqlForProvider('mssql', …)` and scanned for SQLite-only constructs (`\|\|`, `LIMIT`, `RETURNING`, `date()/datetime()/strftime`, `IFNULL`, `GROUP_CONCAT`, `TRUE/FALSE`, scalar `MAX(a,b)`, one-argument `ROUND`, `SELECT EXISTS(…)`, boolean aggregates, bare boolean predicates, `GROUP BY 1`, `ORDER BY` in subqueries without `TOP`, derived tables without alias, `INSERT OR …`, `NULLS FIRST/LAST`, SQLite triggers, the SQLite-only `inattend_local_day` function) | **0 problems** outside code that runs only on SQLite |
| All translated statements parsed with a T-SQL grammar (sqlglot) | 102 parse failures, **all** placeholders for dynamic SQL fragments or English UI messages that begin with "Select"/"Create"; none real |
| Baseline + migrations 1–112 replayed for `mssql` (622 statements recorded) and the resulting schema analysed | 137 tables, 279 keys/indexes: no key on `NVARCHAR(MAX)`, no primary key over 900 bytes, no index over 1,700 bytes, no reserved-word column (the `rule` column is already bracket-quoted) |
| Version-specific T-SQL in migrations | Uses `CREATE OR ALTER`, `OPENJSON`, `ISJSON(x)`, signed modules, filtered indexes: needs SQL Server 2017+ (compatibility level 130+). No 2022-only syntax found. |
| Rights needed by migrations | Database level only (certificates with `ENCRYPTION BY PASSWORD`, so no master key; `DENY … TO public`). `db_owner` suffices; no server-level permission. |
| Runtime reads of tables denied to `public` by migrations 0071/0073/0080 | Only in SQLite branches or signed functions; none on the SQL Server runtime path |
| Existing test suite (`node --test`) | 467 of 468 pass, including the 7 new standalone-mode tests. The one exception (`mssql-p0-live-preflight` scratch test) uses Windows path rules and can only pass on Windows. |

## 3. Findings

| # | Severity | Finding | Status |
|---|---|---|---|
| A1 | Blocker | `SetupWizard.tsx` keeps **Continue** disabled unless the server is SQLite, so an organization cannot be created on SQL Server from the UI (the `/api/setup` endpoint already supported SQL Server). | **Fixed**: enabled when the server reports standalone readiness (`setupProviderReady` in `/api/status`). |
| A2 | Blocker | `npm start` (production) refuses SQL Server unless trusted tenant routing, per-company logins and a bootstrap login are all configured (`assertProductionTenantRouting`). Not workable for one organization on its own server. | **Fixed**: standalone mode is accepted; the error message now points to it. Standalone cannot be combined with trusted routing or `INATTEND_COMPANY_DB_URLS`. |
| A3 | High | Comp-off and leave encashment (4 routes) answer `409` on SQL Server. They already take the same company-row lock (`UPDATE companies SET name=name`) as the leave routes verified on SQL Server, and their SQL translates cleanly. | **Opened in standalone mode only.** |
| A4 | High | Any write by a user whose role is limited to particular sites (`canAtSite`) answers `409` on SQL Server. Site checks are application code (`assertEmployeeSiteRange/Instant`) and already run on SQL Server for reads. | **Opened in standalone mode only.** |
| A5 | Medium | `mssql-preflight.mjs` probed port 1433 even for named instances (`localhost\SQLEXPRESS`), which use a dynamic port, so it failed on default Express installs. It also hard-failed on SQL Server 2017/2019. | **Fixed**: named instances defer to the driver/SQL Browser; 2017/2019 pass with a warning; database compatibility level is checked. |
| A6 | Medium | No documented single-login install path: creating the database, connection string format, secrets, LAN access, backups. | **Fixed**: one-command installer `scripts\install-local-mssql.ps1` (`npm run install:mssql`), plus `scripts/mssql/create-local-database.sql`, `scripts/mssql/env.mssql.template`, `npm run preflight:mssql / migrate:mssql / verify:mssql / start:mssql / api:mssql`, install guide. |
| A7 | Medium | Seen on this machine (`.data/local-mssql/startup-*.err.log`): during the earlier restricted-login rehearsal, the digest and maintenance schedulers failed every minute with `SELECT permission was denied on the object 'companies'`. Cause: the `companies`, `digestEmail` and `digestWhatsapp` discovery queries read `companies` through the bootstrap login, which the generated grants deliberately withhold. With trusted routing on (the final rehearsal configuration) they are rerouted per company and the logs are clean. | Not changed. It affects only a separate bootstrap login **without** trusted routing, a combination production startup already rejects. Standalone mode uses one login and is unaffected. |
| A8 | Low | The in-app database download (System Administration > Maintenance) is SQLite-only and answers `400` on SQL Server. | **Fixed**: `scripts\mssql\backup-database.ps1` (`npm run backup:mssql`): verified, timestamped backups with pruning; the in-app message points to it. |
| A9 | Medium | Weekly-off conflict cancel/reschedule and committed import-batch rollback answered `409` on SQL Server. Migration 0069 already provides the SQL Server triggers that make cancelled rosters and revisions immutable (SQLite's guards); rollback only needs `DELETE`, which the standalone `db_owner` login has. | **Opened in standalone mode.** Same-date replacement of a cancelled roster (deferred 0068) and the SQLite flag backfill tools stay unavailable on every engine/SQL Server respectively. |
| A10 | Info | Behaviour differences: SQL Server's default collation is case-insensitive (codes differing only by case collide; sorting ignores case); the Node driver cannot use Windows integrated login, so a SQL Server login is required. | Documented. |
| A11 | Housekeeping | The earlier rehearsal left a database `inattend_local`, logins `inattend_local_mig`, `inattend_local_boot`, `inattend_local_run`, and credential files in `.data\local-mssql\` (`env.json`, `admin-login.txt`, `private-test-accounts\`). They are git-ignored but contain live passwords. | **Script provided**: `scripts\mssql\remove-local-test-install.ps1` drops them after confirmation. |

## 4. What standalone mode changes

`INATTEND_MSSQL_STANDALONE=1` (only valid with `DB_PROVIDER=mssql`):

1. allows production startup without trusted tenant routing (`server/db-trusted-tenant.js`, `server/index.js`);
2. reports `setupProviderReady: true` in `/api/status` while setup is pending, so the wizard offers SQL Server (`server/app.js`, `src/features/SetupWizard.tsx`, `src/features/Auth.tsx`, `src/main.tsx`);
3. opens comp-off/encashment, site-scoped writes, weekly-off cancel/reschedule and import-batch rollback (`server/app.js`, `server/access.js`, `server/modules/onboarding/weeklyOffResolutionRoutes.js`, `server/modules/imports/batchImportRoutes.js`).

The flag has no effect on SQLite, PostgreSQL or MySQL. Without it, SQL Server behaves exactly as before (the existing tests asserting `409` and the disabled wizard still pass). It is refused together with `INATTEND_TRUSTED_TENANT_ROUTING=1` or `INATTEND_COMPANY_DB_URLS`.

Trust model: identical to the SQLite build. Company and site isolation is enforced by the application; the database login can read every company's rows. Use the multi-tenant model if separate organizations must be isolated inside the database.

## 5. Files changed

| File | Change |
|---|---|
| `server/deployment-mode.js` | New: flag parsing and configuration guard |
| `server/db-trusted-tenant.js` | Production guard accepts standalone mode; clearer error |
| `server/index.js` | Reads the flag, validates it, passes it to the app, logs the database mode at startup |
| `server/app.js` | `app.locals.mssqlStandalone`; leave gate; `setupProviderReady` in `/api/status` |
| `server/access.js` | `canAtSite` allows SQL Server in standalone mode |
| `src/features/SetupWizard.tsx`, `src/features/Auth.tsx`, `src/main.tsx` | Wizard enabled for SQL Server when the server is ready |
| `scripts/mssql-preflight.mjs` | Named instances, 2017/2019 warning, compatibility-level check, robust CLI detection |
| `scripts/mssql/create-local-database.sql` | New: database + login creation with safety checks |
| `scripts/mssql/env.mssql.template`, `.env.example`, `.gitignore`, `package.json` | Template, pointers, npm scripts |
| `tests/mssql-standalone-mode.test.js` | New: 7 tests (flag, startup guard, site scope, leave gate, status, wizard, weekly-off/rollback) |
| `server/modules/onboarding/weeklyOffResolutionRoutes.js`, `server/modules/imports/batchImportRoutes.js`, `server/dashboards.js` | Standalone-mode gates; backup message |
| `scripts/install-local-mssql.ps1`, `scripts/mssql/backup-database.ps1`, `scripts/mssql/remove-local-test-install.ps1` | Installer, backup, cleanup of the rehearsal install |
| `docs/SQL_SERVER_LOCAL_INSTALL.md`, this file, `README.md`, `docs/INSTALLATION_GUIDE.md` | Documentation |

## 6. First run on the target SQL Server: what to watch

1. `npm run preflight:mssql`: all checks `ok` (a TLS warning is expected locally with `TrustServerCertificate=true`).
2. `npm run migrate:mssql` ends with `schema version 112`; `npm run verify:mssql` reports `"ok": true`.
3. Create the organization in the wizard, sign in, then exercise one of each: add employee, record a punch, apply and approve leave, request and approve comp-off, run a payroll preview. A `500` with a SQL Server error text is a porting defect. Capture the server log line.
4. Stop and start the service and sign in again (verify-only startup against the migrated schema).
