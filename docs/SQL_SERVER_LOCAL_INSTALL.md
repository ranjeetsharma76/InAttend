# Installing InAttend on your own SQL Server (standalone mode)

> **Installation paused:** The standalone installer and production startup are blocked pending a least-privilege, database-isolated design and verification. The instructions below describe an experimental proposal, not an approved production installation. Do not run the manual database creation script: it grants `db_owner` to the application login. Existing databases and data have not been removed.

> **Current Phase 1:** One organization may have multiple legal entities and branches in one SQL Server database without RLS. The sections below are historical and do not describe the current gate state: the installer and cleanup remain paused, SQL Server setup in the wizard is disabled, and migration 0068 remains deferred. Use the [Phase 1 status](SQL_SERVER_SINGLE_ORGANIZATION_PHASE1.md) for the current plan.

This guide installs InAttend for **one organization** on a SQL Server you run yourself (on the same PC or on your network). It uses **standalone mode** (`INATTEND_MSSQL_STANDALONE=1`): one SQL Server login for the application, with company and site isolation enforced by the application, exactly as in the SQLite build.

The hardened multi-tenant model (separate company, bootstrap and runtime logins, row-level security, go-live gate) is unchanged and documented in [SQL_SERVER_PRODUCTION_CHECKLIST.md](SQL_SERVER_PRODUCTION_CHECKLIST.md). Use that instead if you host several unrelated organizations in one database.

## 1. Prerequisites

| Item | Requirement |
|---|---|
| SQL Server | **2022 recommended** (Developer, Express, Standard or Enterprise). 2017/2019 pass the preflight with a warning; only 2022 has been verified end to end. |
| Authentication | **SQL Server and Windows Authentication mode** (mixed mode). The bundled Node driver cannot use Windows integrated login. SSMS: right-click the server > Properties > Security, then restart the SQL Server service. |
| Network | **TCP/IP enabled** (SQL Server Configuration Manager > SQL Server Network Configuration > Protocols). Express installs have it off by default. For a named instance (`localhost\SQLEXPRESS`), start the **SQL Server Browser** service, or give the instance a fixed port and use `Server=localhost,<port>`. |
| Node.js | 22.13 or newer (`node --version`). |
| Tools | `sqlcmd` (`winget install sqlcmd`) or SQL Server Management Studio. |

## Quick install (recommended)

In PowerShell, as a Windows account that administers SQL Server:

```powershell
cd C:\InAttend
npm run install:mssql
# SQL Server Express:
npm run install:mssql -- -Server "localhost\SQLEXPRESS"
```

The installer (`scripts\install-local-mssql.ps1`) checks the prerequisites, creates the database and login, writes `.env.mssql` with a generated password and secrets, then runs the preflight, migrations, schema check and web build. It prints the setup key at the end. Running it again is safe: an existing database and `.env.mssql` are reused. Options: `-Database`, `-AppLogin`, `-Port`, `-SkipBuild`. Then continue at step 5.

Sections 2–4 describe the same steps done by hand.

## 2. Create the database and application login

Run once, as a SQL Server administrator, from `C:\InAttend`:

```powershell
sqlcmd -S localhost -E -C -b -i scripts\mssql\create-local-database.sql `
  -v DatabaseName="InAttend" AppLogin="inattend_app" AppPassword="<a long random password>"
```

Use `-S localhost\SQLEXPRESS` for SQL Server Express. In SSMS, open the script, enable **Query > SQLCMD Mode**, uncomment and fill in the three `:setvar` lines and execute. Choose a password of 12+ characters without `'`, `\` or `"`.

The script stops without changing anything if the server is Windows-authentication-only, older than SQL Server 2017, or if the database already exists. It creates the empty database (SIMPLE recovery), the login, and a database user in `db_owner`. It creates no tables.

## 3. Configure the connection

```powershell
Copy-Item scripts\mssql\env.mssql.template .env.mssql
notepad .env.mssql
```

* Put the server, database, login and password into **both** `DATABASE_URL` and `INATTEND_MIGRATION_DATABASE_URL`. Keep the double quotes around the value. Avoid backslashes in the password.
* Generate `INATTEND_SECRET_KEY`, `QR_KIOSK_SECRET`, `SELFIE_SIGNING_SECRET` and `INATTEND_SETUP_KEY` with:
  ```powershell
  [Convert]::ToBase64String([Security.Cryptography.RandomNumberGenerator]::GetBytes(32))
  ```
  Keep `INATTEND_SECRET_KEY` permanently: it encrypts stored SMTP/SFTP credentials.
* `.env.mssql` is git-ignored. Do not share it.

## 4. Check, create the schema, build

```powershell
npm install
npm run preflight:mssql    # connection, TLS, version, compatibility level
npm run migrate:mssql      # creates all tables, signed procedures and triggers
npm run verify:mssql       # read-only schema health check (expect "ok": true)
npm run build              # builds the web interface into dist\
```

`migrate:mssql` should end with `Migrations complete; schema version 112.` It is safe to run again: applied versions are skipped.

## 5. Start and create your organization

```powershell
npm run start:mssql
```

Open `http://localhost:3000`. The first-run screen now offers **Microsoft SQL Server — server configured**. Enter the organization, the first administrator and the setup key from `.env.mssql`.

Then remove the `INATTEND_SETUP_KEY` value from `.env.mssql` and restart. Continue with sites, shifts, leave and employees in the signed-in screens.

For development (auto-migrates at startup, no build needed): `npm run api:mssql`.

## 6. Access from other PCs

Allow inbound TCP 3000 in Windows Firewall and browse to `http://<server-ip-or-name>:3000`. Requests from the page InAttend itself served are accepted automatically. Only if the address in the browser differs from the one the server sees (for example behind a reverse proxy or a port mapping) set `APP_URL` (several: `INATTEND_ALLOWED_ORIGINS=http://a:3000,http://b:3000`) and restart. Put HTTPS (a reverse proxy such as IIS ARR or Caddy) in front before using it outside a trusted LAN, and set `TRUST_PROXY_HOPS=1`.

To run InAttend in the background at boot, create a Windows Task Scheduler task ("At startup", "Run whether user is logged on or not") with program `npm.cmd`, arguments `run start:mssql` and start-in folder `C:\InAttend`.

## 7. Backups

The in-app "download backup" button works only for SQLite. With SQL Server run:

```powershell
npm run backup:mssql
# options: -- -Server "localhost\SQLEXPRESS" -BackupDir "D:\Backups\InAttend" -KeepDays 30
```

`scripts\mssql\backup-database.ps1` writes a timestamped, checksum-verified full backup (compressed except on Express) to SQL Server's backup folder or `-BackupDir`, and deletes backups older than `-KeepDays`. The folder must be writable by the SQL Server service account. Schedule it daily in Windows Task Scheduler, copy the files off the machine, and test a restore. For point-in-time recovery switch to FULL recovery **and** schedule log backups.

## Removing the earlier rehearsal install

An earlier test left a database `inattend_local`, three logins and password files in `.data\local-mssql`. To remove them (it asks you to type the database name first):

```powershell
powershell -ExecutionPolicy Bypass -File scripts\mssql\remove-local-test-install.ps1
```

It also stops any running InAttend server process it finds, after listing it.

## 8. What standalone mode opens, and what stays closed

Opened on SQL Server in standalone mode:

* the first-run setup screen;
* `npm run start:mssql` (production) without per-company logins and RLS;
* comp-off and leave encashment requests and decisions (they take the same company-row lock as the leave routes already verified on SQL Server);
* write actions for users whose roles are limited to specific sites (site checks run in the application, as on SQLite);
* weekly-off conflict **cancel / reschedule** (SQL Server triggers from migration 0069 keep cancelled rosters and revisions immutable, as SQLite's do);
* rolling back a committed bulk-import batch.

Still unavailable on SQL Server:

* the in-app database download (use `npm run backup:mssql`);
* the SQLite-only module-flag backfill/checkpoint maintenance scripts (not needed on a new install);
* replacing a cancelled roster on the **same** date (deferred migration 0068; also a limitation on SQLite).

## 9. Differences from SQLite to be aware of

* **Case-insensitive text.** The default SQL Server collation treats `E001` and `e001` as the same value, so codes that differ only by case cannot both exist, and sort order ignores case.
* **Concurrent users.** SQL Server lets many requests run at once; the app serializes conflicting writes with row locks. A rare deadlock is reported to the user as a failed request and can be retried.
* **Moving existing SQLite data** is not automatic. Start from an empty SQL Server database, or plan a data migration separately.

## 10. Troubleshooting

| Message | Fix |
|---|---|
| `Login failed for user 'inattend_app'` | Mixed-mode authentication is off, or the password in `.env.mssql` differs. Enable mixed mode and restart SQL Server. |
| `self-signed certificate` / `certificate chain` | Local server: `TrustServerCertificate=true`. Network server: install a CA-trusted certificate. |
| `ECONNREFUSED`, `ETIMEOUT`, `Failed to connect` | Enable TCP/IP and restart SQL Server; for named instances start SQL Server Browser or use a fixed port; check the firewall. |
| `Production SQL Server requires trusted tenant routing…` | `INATTEND_MSSQL_STANDALONE=1` is missing from `.env.mssql`. |
| `Database schema verification failed (missing: …)` | Run `npm run migrate:mssql` (production start only verifies). |
| `Production requires an active company-wide System Administrator, or … INATTEND_SETUP_KEY` | First start: set `INATTEND_SETUP_KEY` (32+ characters). |
| `Request origin is not allowed.` | The browser address differs from what the server sees (proxy or port mapping). Add it to `APP_URL` or `INATTEND_ALLOWED_ORIGINS` and restart. |
| `node: .env.mssql: not found` | Create `.env.mssql` from `scripts\mssql\env.mssql.template` in `C:\InAttend`. |
