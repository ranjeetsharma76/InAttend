# InAttend

For a new Windows demo, use the [SQL Server 2022 and 2025 setup, backup and restore guide](docs/LOCAL_SQL_DEMO.md). It uses compatibility level 160 and separate runtime accounts.

Fresh standalone attendance and workforce foundation. The supplied product and dashboard specifications are in `reference/`.

## Run locally

Requires Node.js with the built-in `node:sqlite` module. Install with `npm install`. In PowerShell, run the following in one terminal:

```powershell
cd C:\InAttend
$env:INATTEND_SETUP_KEY = [Convert]::ToBase64String([Security.Cryptography.RandomNumberGenerator]::GetBytes(32))
$env:INATTEND_SETUP_KEY
npm run api
```

In a second terminal run `cd C:\InAttend` and `npm run dev`, then open the Vite address. Use the generated key for the initial administrator setup and keep it secret. Once setup is complete, stop the API, remove the key with `Remove-Item Env:INATTEND_SETUP_KEY`, and restart `npm run api`. SQLite data is stored under `.data/` by default. The server is intentionally limited to local development and refuses production mode.

**Microsoft SQL Server:** to install for one organization on your own SQL Server, follow [docs/SQL_SERVER_LOCAL_INSTALL.md](docs/SQL_SERVER_LOCAL_INSTALL.md).

`DB_PROVIDER=postgres` or `mysql` selects the corresponding driver and requires `DATABASE_URL`. Initial schema creation and basic queries are implemented for all three providers, but only SQLite has been verified locally; PostgreSQL and MySQL require integration testing against actual servers before they can be considered supported for deployment. Additive schema upgrades run automatically through versioned migrations; destructive changes and PostgreSQL/MySQL upgrade paths are not yet tested.

The interface is organized into role workspaces (My Workspace, Manager, HR, Attendance Admin, System Administration) with Attendance and Leave dashboard tabs. Display & Grid Preferences (8 palettes, Light/Dark/System, density, page size, number format) are saved per user, with an organization default. Employees have effective-dated employment and assignments across sites and organization masters. Leave uses typed balances in a ledger with accrual, cancellation and year-end carry-forward; Leave can be switched off per company in Company Settings. Every device event is logged, and events for unmapped device user codes are held for later processing. New sites default to `INATTEND_DEFAULT_TIME_ZONE` (Asia/Kolkata if unset). Database changes are applied by the versioned migration runner in `server/database.js`; add a new migration version rather than editing an applied one. See `docs/REFERENCE_AUDIT.md` for the reference audit and the prioritized gap list.

Current implementation: local bootstrap/sign-in, scoped employee directory, punch evidence and shift-window previews, device inventory and mapped gateway ingestion, employee and manager self-service, individual optional-holiday requests, and an optional single whole-day leave balance pool. Administrators can link an existing account to an employee and add manager access. The payroll handoff is a tested contract function only. Assigned shifts and attendance policy calculation, leave accruals and types, physical device adapters, protected period closing, payroll processing, granular role administration, password recovery, reporting and backup/restore remain unimplemented. Administrator access is split into HR, Attendance and System Administrator roles with named permissions per company; site-restricted roles are not yet enforced. Do not use this foundation for production or represent it as a completed attendance/payroll product.

Do not use the legacy SQLite database as this application's database. Data import requires an explicit migration and validation plan.
