# Phase 1 Single-Organization SQL Server 2022 Target-Environment Checklist

> This checklist covers **target-environment steps a human operator/DBA must perform**. Nothing in the local repository or unit tests certifies a production host.

## 1. TLS & Server Configuration
- [ ] SQL Server 2022 (`16.x+`) installed and patched.
- [ ] CA-trusted TLS certificate bound to SQL Server; clients connect with `Encrypt=true;TrustServerCertificate=false`.
- [ ] Run dry-run first, then read-only check:
  ```powershell
  .\scripts\mssql\verify-target-tls.ps1 -Server "<host>,1433" -Database "<db>"
  .\scripts\mssql\verify-target-tls.ps1 -Server "<host>,1433" -Database "<db>" -Execute
  ```

## 2. Encrypted Backups & Restore Drill
- [ ] Database recovery model set to `FULL`.
- [ ] Scheduled `FULL` + differential + transaction `LOG` backups with `CHECKSUM` and TDE/backup encryption stored off-host.
- [ ] Run dry-run first, then read-only backup history check:
  ```powershell
  .\scripts\mssql\verify-target-backup-plan.ps1 -Server "<host>,1433" -Database "<db>"
  .\scripts\mssql\verify-target-backup-plan.ps1 -Server "<host>,1433" -Database "<db>" -Execute
  ```
- [ ] Perform a full `RESTORE ... WITH STOPAT` drill onto an isolated host, run `DBCC CHECKDB`, and verify migration `0068` remains absent.

## 3. Identities, Secret Rotation & Effective Permissions
- [ ] Separate SQL logins for `migration`, `audit`, and per-company `runtime` / `bootstrap` identities.
- [ ] Zero `db_owner`, `db_datawriter`, `db_ddladmin`, `db_securityadmin`, `db_accessadmin`, `db_backupoperator`, `DELETE`, or DDL on runtime/bootstrap.
- [ ] Distinct `INATTEND_SQL_SECRET_*` references per identity delivered via an approved secret store (never embedded in JSON routing maps, logs, or command lines).
- [ ] Run `inspectSingleOrgPermissions` with the real `audit` and `runtime`/`bootstrap` identities and confirm zero legacy cleanup procedure grants (including role-inherited grants).
- [ ] Rotate all SQL passwords and persistent app secrets (`INATTEND_SECRET_KEY`, `QR_KIOSK_SECRET`, `SELFIE_SIGNING_SECRET`) on schedule and verify clean restart.

## 4. Cutover & Gate Governance
- [ ] Keep `INATTEND_MSSQL_SINGLE_ORG` startup gate **closed** until every target item above passes independent review.
- [ ] Keep migration `0068` deferred and keep `comp-off`, `encashment`, `team/swaps/direct`, import rollback, and site-only writes closed (`409`) until individually approved.
- [ ] Review [SQL_SERVER_SINGLE_ORG_ROUTE_INVENTORY.md](SQL_SERVER_SINGLE_ORG_ROUTE_INVENTORY.md) and [single-org-route-inventory.json](single-org-route-inventory.json) before granting any additional table/procedure permission.
