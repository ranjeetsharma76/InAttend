# InAttend SQL application deployment

For the one-account browser setup, start with [PRODUCTION_RELEASE_GUIDE.md](PRODUCTION_RELEASE_GUIDE.md). This document also describes older deployment models and must not be used as the one-account wizard instructions.

For a fresh home PC installation follow [HOME.md](HOME.md). For an existing installation, do not run the fresh database installer.

## Private HTTPS

Use an approved private IPv4 address and subnet with a stable address reservation. Verify the Windows private network profile and firewall, and arrange a short service maintenance window. From the extracted release invoke the following in elevated Windows PowerShell with your approved values.

```powershell
.\scripts\windows\enable-lan.ps1 -Address $approvedIP -ExpectedSubnet $approvedCIDR
node scripts/windows/check-lan.mjs
```

First activation creates a self-signed server certificate for the machine name and IPv4 address. InAttend binds HTTPS to that address on 443 with a private-profile interface-specific firewall rule. HTTP stays on loopback for local use. For clients, distribute only the public InAttend-LAN.cer from Program Files\InAttend. Verify its SHA-256 fingerprint independently before trusting that certificate on approved clients. A browser without that trust may reject the site. Never distribute lan-private, the PFX, its password or the SQL environment file. Keep the installation path protected.

The scheduled monitor checks both certificate names and warns when fewer than 30 days remain. Plan manual renewal and client trust updates before expiry or an address change. The first-time installer refuses to overwrite a prior TLS configuration. Verify connectivity from a separate authorized device before relying on LAN access. The office role checks can run with NODE_EXTRA_CA_CERTS pointing to the public certificate in PEM format and `node scripts/mssql/accept-demo.mjs --lan` in the original seeded checkout.

This archive targets an already provisioned InAttend database at schema 115, SQL compatibility 160. Use SQL Server 2022 or 2025 with separate runtime, bootstrap and company accounts. Validate a backup before rollout. Never point this package at an unrelated database. The archive contains compiled UI assets, server sources and locked dependencies for installation. It excludes credentials, data, demo provisioning and node_modules.

1. Compare the ZIP SHA-256 with the supplied digest. Extract to a fresh restricted directory on the application host. Use Node 26 with npm and run `npm ci --omit=dev` in that directory.
2. Supply the site's private environment through the service manager. Set NODE_ENV=production, HOST=127.0.0.1, PORT=3000, DB_PROVIDER=mssql, INATTEND_TRUSTED_TENANT_ROUTING=1 and INATTEND_MSSQL_FLAG_STORAGE=organization_v1 for the tested configuration. Provide DATABASE_URL, INATTEND_BOOTSTRAP_DATABASE_URL and INATTEND_COMPANY_DB_URLS (JSON mapping company UUIDs to connection strings) from the approved deployment. Preserve the existing INATTEND_SECRET_KEY. Keep setup and preview disabled. Use trusted certificates, HTTPS and approved origins for remote clients.
3. Start with `npm start` under the application service identity. On a combined local host use `node scripts/mssql/check-local.mjs` as an operator with Windows SQL metadata access. Verify the app and /api/health before switching traffic. Keep the previous release and environment available for rollback. Stop the new instance before restarting the prior version. No database migration runs as part of packaging.
4. On the SQL host, review the local backup path and job owner. For FULL recovery and a running Agent, execute `sqlcmd -S localhost -E -C -b -x -d InAttend -i scripts/mssql/install-agent.sql`. Full backups run at 20:00 and logs hourly at :15 server time. Establish a full backup before the first log backup. Monitor Agent history, disk space and log chain continuity. The jobs never prune files. Define retention and off-machine storage before production.
5. After a full and subsequent log backup, run `powershell.exe -NoProfile -File scripts/mssql/test-recovery.ps1 -WithFirstLog` on the SQL host. This drills only the first contiguous log, using the InAttend logical filenames and a temporary restricted database. Full point-in-time recovery requires all intervening logs.

## Managed retention and notifications

After two verified local InAttend full backups exist, preview with `powershell.exe -NoProfile -File scripts/mssql/configure-retention.ps1`. Add `-Install` to schedule 21:00 daily cleanup. The job checks the local SQL backup directory and msdb records, verifies the two newest full backups and the last full before the cutoff, then expires only strictly named managed files older than both 30 days and the earliest protected full's start. Keep msdb history longer than the retention window. Preserve external copies separately. Check that the nightly full and hourly log jobs are running.

All three jobs report failure in the Windows Application log under SQLSERVERAGENT (event 208 on the tested default instance). The preview command also shows each job's most recent result, where 1 means success. Email is initially off. After Database Mail and an approved SQL Agent operator are configured, use `-Install -EmailOperator 'Operator name'` to enable failure email. Omitting the operator preserves existing notification settings.

## Windows service

For a first installation, extract the archive into a clean staging directory and run `npm ci --omit=dev` there. Keep the private configuration outside staging. Use a protected source directory and a trusted system Node installation. In elevated 64-bit Windows PowerShell run the following from staging.

```powershell
.\scripts\windows\deploy-service.ps1 -Configuration 'D:\Protected\InAttend\.env.mssql'
```

This copies the runtime to Program Files, protects the configuration, registers the service, starts it and installs monitoring. The default assumes port 3000 is free. To cut over from the existing local foreground InAttend process, verify its PID and pass `-ReplaceProcessId` with that number. The installer checks the listener and command line before stopping that process. It refuses an existing destination or service. After a partial failure, inspect the service and destination before retrying. The manual steps below are an alternative for staging and troubleshooting.

### Monitoring

The installer registers **InAttend - Health monitor** every five minutes under the installing Windows identity with S4U logon. This needs local SQL metadata and InAttend backup job history access. Use a local default instance with SQL Agent and the three managed jobs already configured. The monitor checks the service, database health, UI root, slow responses, C drive space, Agent, compatibility, job results and backup freshness. The limits are 5 seconds combined HTTP time, 10 GiB free space, 26 hours for full backups and 90 minutes for logs.

Read `%LOCALAPPDATA%\InAttend\monitor.jsonl` under the task identity. One prior 5 MiB log is retained. Failures produce Windows Application warning 1201 from InAttendMonitor and a nonzero task result. Test with `monitor.ps1 -RequireService -EventLog -TestFailure` and expect exit 1. A missed task cannot report its own absence. Review Task Scheduler last run and next run separately. No monitoring data is sent externally.

### Manual registration

Use 64-bit Windows PowerShell, .NET Framework 4.x and a system-wide installation of Node. Extract to a restricted directory beneath Program Files. Install dependencies and put the private production configuration in .env.mssql with access restricted to administrators and SYSTEM. Confirm that the virtual service account will have read and execute access to Node and the application. Keep the application tree read-only for the service.

1. Run `powershell.exe -NoProfile -File scripts/windows/install-service.ps1 -Mode Build` to compile the host. Use `-Mode Smoke` in staging for an actual SQL-backed startup and stop on loopback port 3198. The smoke instance starts the normal schedulers.
2. Stop other instances before cutover. Run the installer with `-Mode Install` from an elevated console. It registers InAttend under NT SERVICE\InAttend with automatic startup, restart actions and read access to the configuration. It refuses to overwrite an existing service. Review the file ACL and the configured port before starting.
3. Run `Start-Service InAttend` and check /api/health. To roll back registration, stop InAttend, confirm the service binary path using `sc.exe qc InAttend`, then run `sc.exe delete InAttend`. Restore the prior environment and service.

Express editions without Agent require a separate scheduler. Use production monitoring and site-specific capacity testing before release.
