# SQL Server module-flag rollback recovery drill

**Status: preparation only.** This drill does not authorize production cutover, rollback, runtime grants, or go-live. Migration 0068 remains deferred. The application rollback gate and the go-live rollback-integrity gate remain closed.

## Scope and prerequisites

The automated exercises below create synthetic databases and temporary SQL logins on the local default SQL Server 2022 instance. The harness checks the server identity, quiet workload, free space, generated names, database marker, file paths and login SIDs before it acts, and verifies cleanup. It stops if those checks are ambiguous. It does not restore or modify a production database. Run only on an isolated test host with a clean SQL Server model database and a Windows-integrated administrative connection. The scratch directory must meet the harness's ownership and sentinel checks; use an existing verified `.inattend-p0-fixtures/probe-<16 hex>` directory. Do not bypass the checks or reuse a failed run's intent receipt as a cleanup command.

Record the server name from `SERVERPROPERTY('ServerName')`, SQL Server version, operator, change ticket, start and end times, and the commands and complete results in a protected change record. Confirm there are no other active workloads, backup or restore operations. Never record passwords or connection strings. If cleanup is unverified, preserve the intent receipt and investigate the exact resource identity; do not manually drop resources based on their names alone.

## Synthetic rehearsal

From the repository root, substitute the verified instance name and owned scratch directory:

```powershell
node scripts/verify-mssql-rollback-json-disposable.mjs <verified-server-name> <owned-scratch-directory>
node scripts/verify-mssql-flag-reconciliation-disposable.mjs <verified-server-name> <owned-scratch-directory>
```

Run the commands sequentially. Both must exit successfully and report `cleanup: 0 leftovers`. The first checks malformed and ambiguous snapshots, privileges, drift, metadata and RLS guards, failure of the audit insert, and concurrent rollback attempts. It deliberately demonstrates the superseded v5 version-regression defect; that reproduction is expected and does not approve v5. The v6-backed operator candidate must reject that regression. The second exercises backfill, checkpoint, guarded FK cutover, signed rollback, isolation of the other synthetic company, and the closed application rollback gate.

Stop if a check fails, a result is missing, a cleanup check fails, the instance differs from the approved test host, or data does not match expectations. Preserve the output and receipts. Passing synthetic tests is evidence only for the tested build and environment.

## Target-copy recovery preparation

Before any target-copy drill, an independent operator must approve the isolated host, identify a backup and restore point, verify backup integrity, and confirm the restore cannot connect to production services or send notifications. A restored copy is not a harness-owned synthetic fixture: do not run the commands above against it and do not reuse their generated credentials or grants. Prepare a separate, reviewed restore and teardown plan with exact database, file, service and principal identities, access controls, encrypted evidence storage and retention. Verify the copy's migrations, inventory, RLS and permissions, and reconcile checkpoint and audit data before any rollback exercise. Test failure, duplicate execution, concurrent execution and post-recovery data and audit reconciliation. Record independent reviewer and operator sign-off, timing, recovery objectives, discrepancies and remediation.

Target-copy approval and the procedure for controlled temporary permissions are still outstanding. No target-copy restore or rollback is authorized by this document, and neither the external anchor integration nor the recovery drill opens production gates.
