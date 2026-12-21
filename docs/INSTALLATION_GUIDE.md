# InAttend installation and first-time setup

The guided first-run screen creates an organization and its first administrator in a **server-configured, empty SQLite database**. It does not install dependencies, change database connections, create a database server or migrate existing data. The existing signed-in onboarding wizard handles further organization settings.

## Before starting

1. Install the Node.js version required by `package.json` and install the project dependencies using the project's approved package workflow.
2. Decide where the application will run and create a separate, protected location for its SQLite data and backups. Never point a new installation at an existing organization's database.
3. Supply server environment variables using your deployment's secure configuration mechanism. Set `DB_PROVIDER` to `sqlite`, and set `SQLITE_PATH` to the new database location. Set a unique `INATTEND_SETUP_KEY` of at least 32 characters. The server reads environment variables; the example file is a reference, not proof that it is automatically loaded.
4. For production, also provide a persistent `INATTEND_SECRET_KEY` as required by the server. Protect both values and do not put them in source control or share them in chat. Leave preview mode disabled for a real installation.
5. Start the application using the deployment's approved process and open it in a trusted browser. The first-run guide appears only when the database is empty. If setup reports that an existing installation needs recovery, contact an administrator instead of creating a replacement account.

## Guided setup

1. **Database:** Confirm SQLite. The database choice in the screen is informational and does not reconfigure the server.
2. **Organization:** Enter the legal entity name.
3. **Administrator:** Enter the first administrator's name and username, and choose and confirm a strong password.
4. **Review:** Check the details and provide the server setup key. Submit once. The server creates the initial company, site and administrator atomically. Sign in with the new account.
5. Complete sites, attendance, leave and employee settings using the signed-in onboarding and administration screens. Remove the setup key from the server environment and restart according to your deployment procedure. Configure and test protected backups before using real data.

## Guided SQL Server Setup Wizard (5 steps, AssetPlus-style)

InAttend supports a **token-gated 5-step browser setup wizard** for Microsoft SQL Server that creates a brand-new database, initializes the schema, creates your first administrator and optional organization, and automatically provisions **3 restricted SQL Server identities** so the application never runs with `db_owner` or DDL rights.

1. **Database:** Choose **Microsoft SQL Server** (or **SQLite** for single-machine local setup).
2. **Connection:**
   - Click **Generate** on `localhost` to create a 64-character one-time setup token (or paste `INATTEND_SETUP_KEY` from the server environment). Use **Show** / **Copy** as needed.
   - Enter Server / host, Port (default `1433`), optional Named Instance, and Database name.
   - Check **Create database if it does not exist** to let setup create a brand-new database and apply baseline + migrations through **`v135`** (keeping `0068` deferred). Uncheck it if connecting to a pre-created database with a least-privilege login.
   - Choose **Windows Integrated Auth** or **SQL Login**. Note that `sa` is disabled on hardened instances.
   - For local/dev SQL Server with a self-signed certificate, check **Trust server certificate**. Keep it **unchecked** in production with a CA-trusted certificate.
   - Click **Test connection** to verify connectivity (`Ready · Will create DB` for new databases, or `Connected · v135` for existing databases).
3. **Administrator:** Creates the first administrator account (`hr_admin`, `attendance_admin`, and `system_admin` roles) with a live 5-rule password checklist. Existing accounts are never overwritten.
4. **Organization (optional):** Enter your legal entity name, or check **Skip organization setup for now** to create a placeholder entity you can rename later under Organization settings.
5. **Review & Finish:** When creating a new SQL Server database, setup atomically performs all of the following:
   - Creates the database and applies migrations `0001`–`0135` (`0068` deferred, `0` RLS policies).
   - Creates the initial Administrator and optional Organization.
   - Provisions **3 separate restricted SQL logins** with unique strong random passwords (**you do NOT need to memorize or manage these passwords** — InAttend saves them inside protected `.env.mssql` automatically; just keep `.env.mssql` backed up securely):
     - `<db>_boot` — bootstrap discovery only (`EXECUTE` on `dbo.inattend_bootstrap_setup_state`).
     - `<db>_run` — restricted runtime routing login (no `db_owner`, no DDL, no legacy cleanup procs).
     - `<db>_co1` — company-scoped login bound to `dbo.inattend_company_principal_grants` with `EXECUTE` only on approved scoped procedures.
   - Writes `INATTEND_TRUSTED_TENANT_ROUTING=1` and all connection URLs into protected **`.env.mssql`** (`0600`).
   - Permanently locks the setup token in external **`installation-state.json`**.

### Starting InAttend after SQL Server setup

- **Foreground / local run:**
  ```powershell
  npm run api:mssql
  ```
- **Windows Service (`NT SERVICE\InAttend`):** Run in Administrator PowerShell:
  ```powershell
  .\scripts\windows\deploy-service.ps1 -Configuration C:\InAttend\.env.mssql
  ```
  The installer (`scripts/windows/install-service.ps1`) automatically creates the passwordless virtual service account **`NT SERVICE\InAttend`** and locks `.env.mssql` ACLs to `SYSTEM`, `Administrators`, and `NT SERVICE\InAttend`.

### Common setup troubleshooting

- **`Setup is already locked (COMPLETED)`:** Normal after setup finishes. Remove the external `.install-state.json` file only during authorized recovery.
- **`Database "<name>" does not exist` (`Msg 4060`):** Check **Create database if it does not exist** on Step 2, or select an existing database name.
- **`SQL Server rejected the login`:** Verify the login is enabled and unlocked (`sa` is disabled by default) or switch to **Windows Integrated Auth**.
- **TLS certificate validation failed:** Check **Trust server certificate** for local/dev self-signed certificates only. Production requires a CA-trusted certificate (`trustServerCertificate=false`).

## SQL Server and PostgreSQL

**SQL Server for a single organization:** the proposed [standalone installer](SQL_SERVER_LOCAL_INSTALL.md) is paused pending least-privilege and tenant-isolation verification. The notes below describe the multi-tenant SQL Server model; production gates remain closed.

- **SQL Server (`mssql`)**: Migrations `0079` (`dbo.inattend_bootstrap_setup_state`), `0080` (`DENY ... TO public` on flag staging tables), and hardened `0081` (filtered unique indexes on `leave_ledger` and `device_event_log`) are staged in the repository. All sensitive SQL Server workflow gates (leave/holiday writes, manager on-behalf, payroll workflows, attendance policy, weekly-off resolution, and device site/mapping mutations) are closed with HTTP `409` pending live restricted-identity verification. Migration `0079` intentionally fails closed if enabled RLS policies target bootstrap tables. See [SQL Server production checklist](SQL_SERVER_PRODUCTION_CHECKLIST.md).
- **PostgreSQL (`postgres`)**: Network startup remains deliberately blocked pending an authoritative bootstrap count and live PostgreSQL verification.

For production requirements and outstanding RLS and migration work, see [tenant isolation rollout](TENANT_ISOLATION_ROLLOUT.md) and [reconciliation plan](RLS_AND_RECONCILIATION_PLAN.md).

The server's non-production network startup requests migration mode before checking the bootstrap guard. Never point it at an existing database to experiment. Migration `0068` remains deferred; Hindi is not included.
