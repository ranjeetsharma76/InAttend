# InAttend SQL Server 2022 Staging Deployment Runbook

> **Status:** Disposable-fixture results do not approve staging or production. The production gate remains closed; target-host and rollback checks remain outstanding.
> Migration **`0068`** remains **deferred**. **Hindi / `MOD_ESS_I18N`** is out of scope. **`SetupWizard.tsx`** remains SQLite-only.

## 1. Target-Host Prerequisites (Operator / Infra)

1. **SQL Server 2022 (`16.x+`)** with `FULL` recovery model and CA-trusted TLS certificate (`Encrypt=true;TrustServerCertificate=false`).
2. **Persistent secrets (from Secret Manager / Vault — never in source control):**
   - `DB_PROVIDER=mssql`
   - `INATTEND_TRUSTED_TENANT_ROUTING=1`
   - `INATTEND_SECRET_KEY` (32+ chars, persistent across restarts)
   - `QR_KIOSK_SECRET`, `SELFIE_SIGNING_SECRET`
   - Separate SQL Server logins: `INATTEND_MIGRATION_DATABASE_URL`, `INATTEND_BOOTSTRAP_DATABASE_URL`, `DATABASE_URL` (restricted runtime, zero `DELETE`, zero DDL), `INATTEND_RUNTIME_AUDIT_DATABASE_URL`, and `INATTEND_COMPANY_DB_URLS`.
   - The read-only go-live audit connection must have database `VIEW DEFINITION` and server `VIEW ANY DEFINITION` so it can enumerate database users and server logins. The gate fails closed when either inventory is unavailable. Do not grant these audit permissions to application runtime identities. The disposable fixture grants and revokes server metadata access only for its temporary audit login.
3. **External Anchor Store (Required for Production Gate):**
   - Provision an independently controlled WORM/KMS-signed store (e.g., Azure Immutable Blob or S3 Object Lock) outside SQL Server.
   - Wire its authenticated `fetchSignedRecord` / `writeSignedRecord` / `verifySignature` callbacks into [mssql-anchor-adapter-template.mjs](file:///C:/InAttend/scripts/lib/mssql-anchor-adapter-template.mjs).
   - The adapter requires a target-bound authenticated not-found response and explicit `allowInitialize: true` for initialization. Subsequent advances must be the immediate attestation linked to the current anchor. For writes, the provider must implement an atomic conditional update against the returned `versionToken` and confirm that it was conditional; configure `supportsConditionalWrites: true` only after independently verifying this behavior. A callback's claim alone is not evidence of an independently controlled immutable store.
   - After a reported write, the adapter re-reads and authenticates the exact new head and requires a changed version token. A read-back failure means the write **may already have committed**: inspect the external store and retry idempotently; do not initialize a different head. A trusted host can inject a reviewed adapter through the exported `main({ anchorAdapter })` entry point in `scripts/mssql-go-live-gate.mjs`; the standard CLI still supplies no adapter. Selecting and connecting a real provider, proving its trust boundary and conditional-write behavior, and reviewing the trusted host integration remain outstanding. The in-memory adapter tests are not external-store evidence.
   - The database snapshot and external read happen sequentially, not in one cross-system transaction. Exclude inventory changes and administrative DDL for the complete review and cutover window; matching evidence is a point-in-time check, not a guarantee after that window.
   - Bare env hashes (`INATTEND_INVENTORY_ANCHOR_HASH`) and self-declared JSON (`INATTEND_INVENTORY_ANCHOR_JSON`) **never** satisfy `provenanceVerified === true`; the gate also requires the authenticated-adapter mode. An injected adapter is a trusted component and must be independently configured and reviewed; its own boolean is not proof of a real independent store.

## 2. Preflight, Migration & Verification Commands

```powershell
# 1. Preflight check (read-only)
.\scripts\install-mssql.ps1 -PreflightOnly

# 2. Apply the registered migrations (currently through v111, excluding deferred 0068) + schema health check
#    NOTE: Always use the migration runner (invokes applicable preflight checks before signed-object creation).
#    Direct manual sqlcmd/SSMS execution bypasses JS preflight and is an unsupported path
#    (detected post-hoc by procs.flag_maint_* checks in GoLiveCheck; restrict DDL/signing privileges).
.\scripts\install-mssql.ps1 -ApplyMigrations

# 3. Rehearse F-05 FK cutover SQL on a DISPOSABLE COPY first (maintenance window, sqlcmd -I)
node scripts/generate-mssql-flags-cutover.mjs            # forward SQL (throws 51001–51006 on unsafe state)
node scripts/generate-mssql-flags-cutover.mjs --rollback # rollback SQL (throws 51002–51005 on unsafe state)

# 4. Run fail-closed go-live gate (blocks until RLS ON, trusted F-05 FK, zero DELETE, and verified anchor)
.\scripts\install-mssql.ps1 -GoLiveCheck -RuntimePrincipal <runtime_login>
```

## 3. Post-Setup Security Hardening

- Remove `INATTEND_SETUP_KEY` immediately after initial administrator creation.
- `REVOKE EXECUTE ON dbo.inattend_bootstrap_setup_state` from the runtime login after initial setup completes.
- Remember: direct SQL updates to `tenant_module_flags` require `sqlcmd -I` (`SET QUOTED_IDENTIFIER ON;`) and do **not** invalidate the in-process flag cache (use the Admin API or restart Node).

## 4. Backup, PITR & Load-Test Checklist

- Configure scheduled `FULL` + differential + transaction `LOG` backups with `CHECKSUM` to off-host immutable storage.
- Rehearse `RESTORE ... WITH STOPAT` on an isolated database before launch (`verify-pitr-drill.mjs` passed `6/6` locally).
- Run a 15,000-employee load test on the staging host and tune `exceptionsOnly=1` (currently `~24 s` TDS-bound 30-batch scan in [batchedExceptions.js](file:///C:/InAttend/server/modules/heatmap/batchedExceptions.js)).

## 5. Module-Flags Maintenance Permission Matrix & `0101` Recovery

| Operation | Entry Point | `DENY ... TO public` Tables Touched | `db_owner` (non-`dbo`) Status | Current Gate / Path |
| --- | --- | --- | --- | --- |
| Lock 6 or 8 tables (`TABLOCKX, HOLDLOCK`) | `lockNetworkFlagTables` → `EXEC dbo.inattend_lock_flag_tables` | `inattend_company_tenants`, `inattend_tenants`, `tenant_module_flags_v2`, `module_flag_cutover_checkpoints`, `module_flag_cutover_events` (+3 non-denied) | **Works via `SPVC` cert** (`inattend_flag_maint_signer`: 8 `SELECT` + `SCHEMA::dbo VIEW DEFINITION`) | Live-verified (`0101`); perms end when `EXEC` returns |
| Backfill (`copyFlagPlan` / `apply: true`) | `backfillNetworkModuleFlags` → `EXEC dbo.inattend_fm_v2_backfill_copy` (`0103`) | `inattend_company_tenants`, `inattend_tenants`, `tenant_module_flags_v2` | **Works via `SPVC` cert** (`inattend_flag_maint_v2_signer`, actor=`ORIGINAL_LOGIN()`) | Live-verified (`0103`); dry-run uses `0102` read procs |
| Checkpoint (`createNetworkFlagCheckpoint`) | `createNetworkFlagCheckpoint` → `EXEC dbo.inattend_fm_v8_record_checkpoint` (`0110`) | Above + `module_flag_cutover_checkpoints`, `module_flag_cutover_events` | **No automatic operator grant** | Disposable verification only; superseded direct checkpoint execution is **DENIED** |
| Rollback (`rollbackNetworkFlags`) | Application wrapper | Above + `tenant_module_flags`, `module_flag_audit` | **Disabled** | `0108` installs a signed v6 procedure denied to `public` and a separate signed operator entry point with no automatic operator grants. Fixture-only grants do not authorize production use. |
| F-05 FK cutover / rollback | `scripts/generate-mssql-flags-cutover.mjs` | Reads `inattend_company_tenants` + DDL on `tenant_module_flags` | **Blocked** (`Msg 229` + DDL) | `dbo` maintenance window only; `sqlcmd -I`; database-wide metadata visibility required. Forward cutover rejects non-identity legacy flag ownership and shared tenants (`51006`). Rollback rejects changed ownership, shared tenants, cross-company overrides, and non-exact active status (`51006`). Neither direction performs data reconciliation. |

**Actor attribution note (`ORIGINAL_LOGIN()`):** `0103`–`0105` bind `actor_id` / `actor_person_id` to `LEFT(ORIGINAL_LOGIN(), 64)` inside SQL Server, preventing callers from spoofing another operator's ID. If a single shared SQL service account is used by multiple humans, `ORIGINAL_LOGIN()` identifies the SQL login rather than the individual human operator — assign individual or federated maintenance logins with external change-ticket correlation.

**Superseded write-proc `DENY` chain:** `0103` denies `inattend_fm_insert_staged_flag`, `inattend_fm_insert_checkpoint`, and `inattend_fm_insert_cutover_event` to `public`; `0104` denies `inattend_fm_v2_execute_rollback` to `public`; `0105` denies `inattend_fm_v3_execute_rollback` to `public`. `GoLiveCheck` enforces exact grant counts (`v2`=16, `v3`=13, `v4`=13, zero `WITH GRANT OPTION`, zero extra grants, zero roles) and exact `OBJECT_DEFINITION` SHA-256 hashes.

`0106` denies v4 rollback to `public`; `0107` creates a staged v5 procedure and denies its execution to `public`. Fixture tests reproduce a v5 row-version regression. `0108` adds a signed v6 procedure that rejects that regression, while keeping direct execution denied and granting no operator access. Disposable tests grant the signed operator entry point only to their temporary operator. The application rollback gate remains closed. There is no authorized signed operator event writer. Keep all deny rules and obtain independent review before any future authorization.

Migration `0109` stages signed checkpoint and cutover procedures with no automatic operator grants. The checkpoint compares all serialized legacy and staged fields before invoking the pinned signed checkpoint writer, whose direct execution is denied to `public`. The cutover requires the trusted legacy FK, rechecks the checkpoint under table locks, and performs the FK change and event insert inside the same procedure and caller transaction. A failed event insert rolls back that transaction even if its caller catches the error. Its certificate has `ALTER` on the flag table and `REFERENCES` on tenants: this powerful authority requires independent operational review. Fixture-only operator grants do not authorize production use. Keep cutover and rollback gates closed until target-copy reconciliation and remaining production checks are complete. Administrative DDL exclusion still requires a maintenance window.

Migration `0110` adds signed wrappers for checkpoint, cutover, and operator rollback that reject noncanonical UUIDs before calling the pinned prior procedures. Their superseded direct entry points are denied to `public`; no operator or runtime grants are added. The wrappers and delegated signatures are checked for integrity, but they do not constitute rollback approval. The production rollback integrity gate remains closed, and direct privileged migration execution remains an operational risk requiring controlled DDL access.

The disposable rollback fixture exercised the signed v8 operator entry point backed by v6: malformed checkpoint data, version regression, missing metadata and active cross-schema RLS were rejected; two concurrent rollback attempts produced one committed event; and an injected audit-event failure left the caller transaction uncommittable and no partial update. The fixture also reproduced the known version regression in the superseded v5 procedure. These local results do not establish independent deployment validation, target-copy recovery, or production rollback approval. The application and go-live rollback gates remain closed.

Use the [rollback recovery drill](SQL_SERVER_ROLLBACK_RECOVERY_DRILL.md) to rehearse the synthetic workflow and prepare independent target-copy verification. A target-copy restore, permissions plan and recovery test remain separate work.

The production FK gate and F-05 generator require a trusted, enabled FK with `NO ACTION` for both update and delete and enforcement for replication. Migration `0111` adds a signed v9 cutover wrapper that checks those conditions under a table lock before delegating to the pinned signed v8/v7 procedures, and denies the superseded v8 cutover entry point to `public`. It adds no operator or runtime grants. On a disposable local SQL Server 2022 fixture, the registered migrations through 0111 passed all 45 schema-health checks; the restricted operator workflow rejected unsafe FK actions, replication exemption, disabled, untrusted, missing, duplicate and wrong-target FKs. It also verified checkpoint drift rejection, a single concurrent winner, atomic failure of the FK change when the event insert fails, and the fixture rollback path. Temporary database, files and logins were verified removed. These tests do not replace independent review or target-copy reconciliation. Keep operator access and production cutover and rollback gates closed; retain the maintenance window and administrative DDL exclusion.

The go-live gate requires complete, strictly typed migration evidence, explicitly rejects an applied or unverified `0068`, and compares the configured company count against the independently observed inventory, attestation, principal bindings, and effective-permission checks. An OK flag without matching counts is insufficient.

Company binding evidence also requires the expected schema-bound scope-function definitions and enabled single-column principal key. The check accepts only the two exact reviewed LF and CRLF forms. Effective-permission inspection checks impersonation of each visible database user and server login using the actual runtime identity; unknown or incomplete results block the gate. Administrative DDL must remain excluded while the audit runs.

The v6 and v7 signer checks reject additional signatures and broad `public` permissions on their protected objects. Disposable tests also check v7 grant-option escalation and direct or role-inherited runtime execution. These catalog checks do not prevent a privileged DBA from changing security metadata between checks; run attestations in the controlled maintenance window.

**`0101`–`0105` certificate-rotation / tamper recovery (maintenance window, `dbo` only):**
1. Stop app instances and verify no active maintenance transactions hold `TABLOCKX`.
2. If `procs.flag_maint_signer` fails in `GoLiveCheck`: inspect `OBJECT_DEFINITION(OBJECT_ID(N'dbo.inattend_lock_flag_tables', N'P'))`, `sys.crypt_properties`, and `sys.certificates` (`inattend_flag_maint_cert`). Never ignore a SHA-256 mismatch.
3. For planned certificate rotation or tamper recovery, ship a **new additive migration** (never edit applied `0101`) that drops the old signature, recreates the exact reviewed procedure body, creates a new certificate/login-less signer with the exact 8 `SELECT` + `SCHEMA::dbo VIEW DEFINITION` grants, signs with `ADD SIGNATURE`, removes the private key (`REMOVE PRIVATE KEY`), updates `EXPECTED_FLAG_MAINT_PROC_SHA256`, and re-runs `GoLiveCheck`.

## 6. Workflows Currently Open vs. Closed (`409`)

- **Open & live-verified on SQL Server 2022 (under restricted logins, zero `DELETE`):** company-wide reads, core leave writes, `POST /api/optional-holidays`, `POST /api/team/holidays/:id/decision`, manager on-behalf, payroll close/seal, attendance policy/overtime, site-bound device register/assign/credential-revoke, and `POST /api/devices/events/:id/mapping-review` (`7/7` edge matrix incl. `[201,409]` concurrent race).
- **Self optional-holiday requests enabled on SQL Server:** the disposable HTTP fixture exercised scoped principals under all five generated RLS policies and zero runtime `DELETE`; it verified a valid request, concurrent duplicate, missing manager, cross-company and cross-site rejection, sealed-period guard, and audit entry. Submission shares the company transaction lock used by decisions. This is not target-host deployment evidence.
- **Still closed (`409`):** `POST /api/org/companies` (under `trustedTenantRouting=true`; use `onboardMssqlCompanyAtomic` in maintenance window), `comp-off`, `encashment`, `team/swaps/direct`, `canAtSite` site-only mutations, Tier 2 import rollback, and `0068`-bound weekly-off routes. Comp-off and encashment submission now take the company lock; comp-off validates the actual shift date, and encashment availability uses exact decimal subtraction. They remain closed pending SQL Server workflow, concurrency, sealed-period and idempotency verification.
