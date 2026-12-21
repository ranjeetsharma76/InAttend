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

## SQL Server and PostgreSQL

**SQL Server for a single organization:** the proposed [standalone installer](SQL_SERVER_LOCAL_INSTALL.md) is paused pending least-privilege and tenant-isolation verification. The notes below describe the multi-tenant SQL Server model; production gates remain closed.

- **SQL Server (`mssql`)**: Migrations `0079` (`dbo.inattend_bootstrap_setup_state`), `0080` (`DENY ... TO public` on flag staging tables), and hardened `0081` (filtered unique indexes on `leave_ledger` and `device_event_log`) are staged in the repository. All sensitive SQL Server workflow gates (leave/holiday writes, manager on-behalf, payroll workflows, attendance policy, weekly-off resolution, and device site/mapping mutations) are closed with HTTP `409` pending live restricted-identity verification. Migration `0079` intentionally fails closed if enabled RLS policies target bootstrap tables. See [SQL Server production checklist](SQL_SERVER_PRODUCTION_CHECKLIST.md).
- **PostgreSQL (`postgres`)**: Network startup remains deliberately blocked pending an authoritative bootstrap count and live PostgreSQL verification.

For production requirements and outstanding RLS and migration work, see [tenant isolation rollout](TENANT_ISOLATION_ROLLOUT.md) and [reconciliation plan](RLS_AND_RECONCILIATION_PLAN.md).

The server's non-production network startup requests migration mode before checking the bootstrap guard. Never point it at an existing database to experiment. Migration `0068` remains deferred; Hindi is not included.
