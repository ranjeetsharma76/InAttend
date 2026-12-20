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
3. **External Anchor Store (Required for Production Gate):**
   - Provision an independently controlled WORM/KMS-signed store (e.g., Azure Immutable Blob or S3 Object Lock) outside SQL Server.
   - Wire its authenticated `fetchSignedRecord` / `writeSignedRecord` / `verifySignature` callbacks into [mssql-anchor-adapter-template.mjs](file:///C:/InAttend/scripts/lib/mssql-anchor-adapter-template.mjs).
   - The adapter requires a target-bound authenticated not-found response and explicit `allowInitialize: true` for initialization. Subsequent advances must be the immediate attestation linked to the current anchor. For writes, the provider must implement an atomic conditional update against the returned `versionToken` and confirm that it was conditional; configure `supportsConditionalWrites: true` only after independently verifying this behavior. A callback's claim alone is not evidence of an independently controlled immutable store.
   - Bare env hashes (`INATTEND_INVENTORY_ANCHOR_HASH`) and self-declared JSON (`INATTEND_INVENTORY_ANCHOR_JSON`) **never** satisfy `provenanceVerified === true`.

## 2. Preflight, Migration & Verification Commands

```powershell
# 1. Preflight check (read-only)
.\scripts\install-mssql.ps1 -PreflightOnly

# 2. Apply the registered migrations (currently through v108, excluding deferred 0068) + schema health check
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
| Checkpoint (`createNetworkFlagCheckpoint`) | `createNetworkFlagCheckpoint` → `EXEC dbo.inattend_fm_v2_record_checkpoint` (`0103`) | Above + `module_flag_cutover_checkpoints`, `module_flag_cutover_events` | **Works via `SPVC` cert** (server builds `FOR JSON PATH` snapshot, actor=`ORIGINAL_LOGIN()`) | Live-verified (`0103`); legacy `0102` insert proc **DENIED** |
| Rollback (`rollbackNetworkFlags`) | Application wrapper | Above + `tenant_module_flags`, `module_flag_audit` | **Disabled** | `0108` installs a signed v6 procedure denied to `public` and a separate signed operator entry point with no automatic operator grants. Fixture-only grants do not authorize production use. |
| F-05 FK cutover / rollback | `scripts/generate-mssql-flags-cutover.mjs` | Reads `inattend_company_tenants` + DDL on `tenant_module_flags` | **Blocked** (`Msg 229` + DDL) | `dbo` maintenance window only; `sqlcmd -I`; database-wide metadata visibility required. Forward cutover rejects non-identity legacy flag ownership and shared tenants (`51006`); it is not a data reconciliation. |

**Actor attribution note (`ORIGINAL_LOGIN()`):** `0103`–`0105` bind `actor_id` / `actor_person_id` to `LEFT(ORIGINAL_LOGIN(), 64)` inside SQL Server, preventing callers from spoofing another operator's ID. If a single shared SQL service account is used by multiple humans, `ORIGINAL_LOGIN()` identifies the SQL login rather than the individual human operator — assign individual or federated maintenance logins with external change-ticket correlation.

**Superseded write-proc `DENY` chain:** `0103` denies `inattend_fm_insert_staged_flag`, `inattend_fm_insert_checkpoint`, and `inattend_fm_insert_cutover_event` to `public`; `0104` denies `inattend_fm_v2_execute_rollback` to `public`; `0105` denies `inattend_fm_v3_execute_rollback` to `public`. `GoLiveCheck` enforces exact grant counts (`v2`=16, `v3`=13, `v4`=13, zero `WITH GRANT OPTION`, zero extra grants, zero roles) and exact `OBJECT_DEFINITION` SHA-256 hashes.

`0106` denies v4 rollback to `public`; `0107` creates a staged v5 procedure and denies its execution to `public`. Fixture tests reproduce a v5 row-version regression. `0108` adds a signed v6 procedure that rejects that regression, while keeping direct execution denied and granting no operator access. Disposable tests grant the signed operator entry point only to their temporary operator. The application rollback gate remains closed. There is no authorized signed operator event writer. Keep all deny rules and obtain independent review before any future authorization.

The disposable reconciliation fixture exercises experimental signed checkpoint and cutover procedures. The checkpoint candidate compares all serialized legacy and staged fields before invoking the existing checkpoint writer. The cutover candidate requires the trusted legacy FK, rechecks the checkpoint under table locks, and performs the FK change and event insert inside the same procedure and caller transaction. A failed event insert rolls back that transaction even if its caller catches the error. The fixture grants its certificate `ALTER` on the flag table and `REFERENCES` on tenants; this powerful authority requires independent review. These procedures are not migrations or authorized operator workflows, and the existing deployed checkpoint writer can still capture divergent values. Keep cutover and rollback gates closed until the candidates and signer privileges are reviewed, hardened, and tested against target-copy data. Administrative DDL exclusion still requires a maintenance window.

**`0101`–`0105` certificate-rotation / tamper recovery (maintenance window, `dbo` only):**
1. Stop app instances and verify no active maintenance transactions hold `TABLOCKX`.
2. If `procs.flag_maint_signer` fails in `GoLiveCheck`: inspect `OBJECT_DEFINITION(OBJECT_ID(N'dbo.inattend_lock_flag_tables', N'P'))`, `sys.crypt_properties`, and `sys.certificates` (`inattend_flag_maint_cert`). Never ignore a SHA-256 mismatch.
3. For planned certificate rotation or tamper recovery, ship a **new additive migration** (never edit applied `0101`) that drops the old signature, recreates the exact reviewed procedure body, creates a new certificate/login-less signer with the exact 8 `SELECT` + `SCHEMA::dbo VIEW DEFINITION` grants, signs with `ADD SIGNATURE`, removes the private key (`REMOVE PRIVATE KEY`), updates `EXPECTED_FLAG_MAINT_PROC_SHA256`, and re-runs `GoLiveCheck`.

## 6. Workflows Currently Open vs. Closed (`409`)

- **Open & live-verified on SQL Server 2022 (under restricted logins, zero `DELETE`):** company-wide reads, core leave writes, `POST /api/optional-holidays`, `POST /api/team/holidays/:id/decision`, manager on-behalf, payroll close/seal, attendance policy/overtime, site-bound device register/assign/credential-revoke, and `POST /api/devices/events/:id/mapping-review` (`7/7` edge matrix incl. `[201,409]` concurrent race).
- **Still closed (`409`):** `POST /api/org/companies` (under `trustedTenantRouting=true`; use `onboardMssqlCompanyAtomic` in maintenance window), `self/holidays/*/request`, `comp-off`, `encashment`, `team/swaps/direct`, `canAtSite` site-only mutations, Tier 2 import rollback, and `0068`-bound weekly-off routes.
