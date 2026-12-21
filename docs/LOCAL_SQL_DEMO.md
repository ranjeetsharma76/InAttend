# Local InAttend SQL Server demo

This Windows setup is for an empty single-company demo on a local SQL Server 2022 or 2025 instance. The SQL scripts target compatibility level 160. The installation rehearsal ran on SQL Server 2025. Test again on the actual 2022 engine before deployment. A 2025 database backup cannot be restored onto 2022. Use migrations and a reviewed logical data transfer between engine versions.

## Install from a clean clone

Use a Windows account that administers the local SQL instance. Install Node with built-in SQLite support, npm, Microsoft ODBC SQL command-line utilities 17 or 18 and sqlcmd on PATH. Use a default local TCP endpoint at 127.0.0.1 port 1433 with mixed authentication. Run the commands from the repository root.

```powershell
npm.cmd ci
npm.cmd run build
node scripts/mssql/install-demo.mjs --check
node scripts/mssql/install-demo.mjs --rehearse
node scripts/mssql/install-demo.mjs --install
npm.cmd run api:mssql
```

The check reports the SQL major version and whether InAttend exists. Rehearsal creates a unique scratch database and logins, migrates it, checks the schema and routing and removes the scratch resources. Installation stops on an existing database, login or local credential file. It never upgrades an existing installation. On failure review the generated resources and error before retrying.

The installer creates the database, migrates through version 115 with 0068 deferred, retires its temporary migration login, transfers certificate ownership to dbo, and provisions three separate SQL identities using demo-grants.sql. The grant set is for local development only. The default web server binds to 127.0.0.1. Encrypted SQL connections trust the local server certificate. No production release or SQL setup gates are opened.

Open [InAttend](http://127.0.0.1:3000) as localadmin using the generated .data/localadmin.txt file. Keep this file and .env.mssql private. Change the initial password and protect the encryption key separately from database backups. The fresh demo starts with one company, one site and an administrator. It does not copy office employees, templates, credentials, feature settings or pay records.

## Configure state rules

With Full Statutory payroll enabled, open [Payroll and closing → LWF · 24Q · Gratuity · Bonus](http://127.0.0.1:3000/#/hr/payroll?section=compliance). Select the work state. Save the default first. Other states have independent welfare amounts, frequency and months. The global switch on the default controls all states. Confirm the assigned site state and contributions for each payroll location before generating pay runs.

Professional tax supports salary ranges, month exceptions and categories. Empty upper limits are open-ended. Verify local requirements before using the demo rates. A category-specific band requires a mapped employee field. The office demo uses cf_10 labelled PT category (M/F), with M and F options. A fresh installation needs its own approved field mapping in company_settings.data.payrollStateRules.ptCategorySlot before using those bands.

## Automated local backups

```powershell
powershell.exe -NoProfile -File scripts/mssql/schedule-inattend.ps1 -At 18:00 -RunNow
Get-ScheduledTaskInfo -TaskName 'InAttend - Daily verified backup'
powershell.exe -NoProfile -File scripts/mssql/test-recovery.ps1
```

Task Scheduler runs the backup under the signed-in Windows user. Keep the checkout in place. The task requests missed-run catch-up and writes full checksummed backups to the instance backup directory. Verify the last task result is zero and monitor disk space. The scheduled command does not prune old backups. It does not set up transaction log backups, off-machine replication or unattended service credentials. Plan log backups for databases in FULL recovery, and set retention and off-machine storage before relying on this for production.

The drill finds the latest managed backup in SQL Server backup history, or accepts -BackupName with a managed filename. It requires logical files InAttend and InAttend_log. It restores to unique restricted files, runs DBCC CHECKDB, checks the migration ledger and user data, then deletes only the verified scratch copy. Inspect failed drills individually. A server rebuild also needs matching logins, configuration, encryption keys, and any external files.
