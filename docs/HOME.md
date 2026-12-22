# Home PC installation on SQL Server 2022

This package creates a fresh local InAttend Demo with Main site and localadmin. It does not restore the office database or transfer office accounts, certificates, employee records, site settings or payroll. The release targets SQL Server 2022 at compatibility 160. The office PC runs 2025, so the native 2022 check must pass on the home PC.

## Prerequisites

Use Windows x64 with .NET Framework 4.8 and Windows PowerShell 5.1. Install Node 26 system-wide, npm, Microsoft ODBC SQL command-line utilities 17 or 18 and a default SQL Server 2022 instance with SQL Agent. For home development use Developer edition. This automated path requires a running Agent, mixed authentication, local TCP 1433, an installation operator with local SQL sysadmin and Windows administrator rights, and a writable local SQL backup directory. Keep SQL ports private. This installer is not an upgrade path and does not support Express.

1. Check the ZIP using Get-FileHash against the separate SHA-256 file. Extract into a new private staging directory outside Program Files. Keep the directory restricted to the installer and administrators.
2. From the extracted root run the following in Windows PowerShell. Package installation requires access to the npm registry or an already populated cache.

```powershell
powershell.exe -NoProfile -File .\scripts\windows\install-home.ps1 -SingleLogin
```

3. Confirm engine major 16, schema 141, 45 checks and scratch cleanup. If another major version is detected, stop. For installation reopen the same directory in elevated Windows PowerShell using the same account.

```powershell
powershell.exe -NoProfile -File .\scripts\windows\install-home.ps1 -SingleLogin -Install
```

4. The installer repeats the rehearsal, checks for existing targets, provisions InAttend, sets up full and hourly log backups and 30-day retention, tests recovery, registers the service and installs monitoring. If any stage fails, inspect its output and the existing installation before retrying. Keep the generated .env.mssql protected for recovery. Sign in at http://127.0.0.1:3000 using localadmin and the password stored in .data/localadmin.txt. Change that password and secure the updated credentials before sharing access.
5. Verify the InAttend service and the InAttend - Health monitor task. Review the Application event log, test backup history and configure actual business rules before entering any employee data.

Home LAN access is off by default. Use a separate certificate and the actual home network values only after authorizing the home subnet. See DEPLOY.md. Never transfer the office private key or add office network settings to a home computer.

The script installs production dependencies when node_modules is absent. The first command rehearses setup in a disposable database with a temporary second company. The second command requires a fresh target and repeats the rehearsal before installing. For a fresh SQL Server 2025 machine add -Allow2025 to both commands. Compatibility remains 160. Omit -SingleLogin to retain the original three-account installation.

With -SingleLogin each person still signs in individually. One restricted SQL login serves the organization. InAttend enforces company access in the application. The protected .env.mssql contains the SQL connection and application key. Keep a restricted recovery copy separately from the database backup. A database backup alone cannot recreate the SQL Server login on a different instance.

To test the full backup and every contiguous managed log through the latest recorded log on the same recovery fork, run the following after the first log job succeeds.

```powershell
powershell.exe -NoProfile -File .\scripts\mssql\test-recovery.ps1 -WithAllLogs
```
