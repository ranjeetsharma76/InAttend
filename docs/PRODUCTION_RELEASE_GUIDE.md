# InAttend: first-time SQL Server setup

This guide is for a **new** installation on Windows with one application SQL account. Each person still signs in with their own InAttend account. The application enforces company permissions; the shared SQL account does not provide a database-enforced boundary between companies. No RLS is configured by this setup.

## Windows EXE installer

The self-contained x64 `InAttend-Setup` executable includes Node.js and the application dependencies; SQL Server is a separate prerequisite. Verify its SHA-256 checksum. The default is `C:\Program Files\InAttend`; this must be a new folder, and setup must be run as administrator. Sign in as the Windows account that will subsequently run InAttend, then right-click the installer and choose **Run as administrator**. Approving elevation with a different administrator account would bind the protected credential to that other account. The installer will not overwrite an existing folder. Copy the one-time token shown by the installer, then open the browser wizard and follow the SQL Server steps below. Keep the installer window open until setup completes; it closes automatically after the SQL-backed application is healthy. The application can later be opened from the InAttend Start menu shortcut, or by running `InAttend.exe` in the installation folder under the same Windows account.

The installer does not configure automatic startup, database backups, off-host copies, or LAN HTTPS. Arrange those for the target installation before relying on it. The locally built EXE is not digitally signed; production distribution should use your organization's approved code-signing process. The installed SQL credential is bound to the setup Windows account unless the separate service recovery process is configured and tested.

The one-account browser setup is currently marked experimental in the application. A guarded local SQL Server test created and migrated a fresh database, provisioned one restricted login, stored its credential using DPAPI, and exercised production startup and sign-in. A synthetic credential recovery drill also passed under a temporary `NT SERVICE\InAttend` identity. The kiosk PIN, physical biometric device, actual deployment certificates and recovery on a second computer remain to be tested when those resources are available. Validate the actual target and backup arrangements before relying on it. This is not an upgrade or database-restore procedure; preserve existing installations and backups.

## 1. Prepare the computer

- Install a supported Windows x64 system and SQL Server 2022 or 2025. Use a SQL Server edition licensed for your deployment. The EXE includes Node.js; the ZIP installation requires Node.js 22.13 or newer with npm separately.
- Enable SQL Server TCP/IP and have the server name, port or named instance, and a **new, dedicated database name** ready. Either arrange a temporary SQL setup login with permission to create the database and application login, or use the wizard's managed temporary-login option when its Windows SQL administrator and mixed-authentication prerequisites are met.
- Use a trusted SQL Server certificate for production. The wizard can test the connection before making changes.
- Choose the Windows identity that will run InAttend. Create an existing, access-controlled local directory for its protected SQL credential. The wizard checks whether that directory is writable by other identities. Windows DPAPI ties the credential to the identity used for setup; running as a different identity requires the separately configured and tested recovery process in [SINGLE_SQL_SERVICE_RECOVERY.md](SINGLE_SQL_SERVICE_RECOVERY.md).
- Reserve local port 3000 and choose a restricted installation folder. The setup wizard listens only on `127.0.0.1`.

## 2. ZIP installation: extract and start setup

If you used the EXE installer, skip this section and continue with section 3.

1. Verify the ZIP's SHA-256 digest against its accompanying `.sha256` file. Extract it into a new, access-controlled directory on the target computer.
2. Open Windows PowerShell in the extracted directory under the **same Windows identity** that will run InAttend. Install the locked production dependencies:

   ```powershell
   npm ci --omit=dev
   ```

3. Start the wizard, replacing the example with your existing protected local directory:

   ```powershell
   powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\scripts\windows\start-setup.ps1 -SecretDirectory 'C:\Protected\InAttendSecrets'
   ```

4. At the prompt, choose a one-time setup token of 32–256 characters. Input is hidden. Keep the PowerShell window open and open `http://127.0.0.1:3000` in a browser.

The launcher refuses to overwrite an existing setup state or `.env.mssql`. If setup is interrupted or reports an error, inspect the database, SQL login, protected credential directory and setup state before retrying; do not blindly rerun a fresh installation over an existing target.

## 3. Complete the wizard

1. Choose **Microsoft SQL Server** and continue.
2. Enter the setup token, server and database name. Enter temporary SQL setup credentials or select **Create temporary SQL login automatically** when available. Keep TLS and certificate verification enabled for production. Select **Test connection** and resolve any reported error before continuing.
3. Enter the first administrator's name, username and strong password. Keep the administrator credentials in your approved password manager.
4. Enter your organization name, or choose the placeholder if you will complete it after signing in.
5. Review the database, account model and security settings. Select **Complete & lock setup**. Creating a database and applying migrations can take time.
6. On **Configuration saved**, select **Start InAttend**. The wizard opens sign-in only after it confirms the restarted server is connected to SQL Server. If it cannot confirm startup, inspect the server and configuration before trying again.

## 4. Finish configuration and operations

Sign in as the new administrator. Configure sites and time zones, departments, employees and reporting managers, shifts, weekly offs, leave types and holidays, then review any optional modules and policies you intend to use. Check the home and team workflows with representative accounts before entering live data.

The wizard saves `.env.mssql` and the protected credential in the directory you supplied. Restrict access to both, retain the application encryption key, and back up the configuration and credential recovery materials separately from the database. Do not distribute temporary setup credentials or the setup token. Establish automatic database backups, off-machine copies, retention, failure alerts and a recovery procedure for the actual installation.

Automatic startup must use the **same Windows identity** as the DPAPI credential unless credential recovery has been configured and tested for the service identity. The older `deploy-service.ps1` uses a different virtual service account and must not be used directly with a wizard-created CurrentUser credential. LAN access requires a separately configured trusted HTTPS endpoint, firewall rules and client connectivity checks; see [DEPLOY.md](DEPLOY.md) for the existing LAN procedure.

When started from the Windows desktop launcher, InAttend reuses its own healthy running server instead of starting a duplicate. If the server is stopped and InAttend is installed in Program Files, Windows asks for administrator approval to start it; use the same Windows account as setup. Once every registered app tab has closed, it waits 30 seconds before a graceful shutdown; active requests delay shutdown. If a browser closes without reporting its page exit, the server may remain running and the next launch reuses it. Desktop shutdown also stops its background work. A separately managed Windows service and LAN deployment do not use this desktop shutdown behavior.

For SFTP integrations, obtain the server's SHA-256 host key fingerprint from the provider through a trusted channel and enter it in the connection settings. Without a fingerprint, the connection does not verify the server's identity. A local packaged transport test covered connection, authentication, fingerprint checks and file operations; verify connectivity and permissions against your actual provider before using it.

## Uninstalling the EXE installation

Verify the database backup and credential recovery materials first. Stop InAttend and any separately configured service or startup task. Closing the browser does not necessarily stop the server. For the default installation, an administrator can stop only processes running the installed runtime with the following PowerShell command; adjust the path if InAttend was installed elsewhere:

```powershell
Get-CimInstance Win32_Process | Where-Object { $_.ExecutablePath -eq 'C:\Program Files\InAttend\runtime\node.exe' } | ForEach-Object { Stop-Process -Id $_.ProcessId }
```

Under the Windows account that installed the application, select **InAttend** in **Settings → Apps → Installed apps → Uninstall**, or run `UninstallInAttend.exe` from the installed folder. Approve administrator elevation when requested for Program Files. Older installations made before the uninstaller was added will not have this entry or executable.

The uninstaller removes application files recorded in its package manifest, the matching current-user Windows uninstall registration and the matching Start menu shortcut. It preserves the SQL database and logins, `.env` configuration, `.data` directory, protected credentials, backups and unknown files. It does not stop or remove separately installed services, scheduled jobs or automatic-startup settings. The uninstaller and installation marker remain in the folder. If a file is in use or removal is denied, resolve the reported issue and run it again. A fresh installer requires a new folder; handle retained configuration and data through your approved recovery or retention process before reusing that location.

# Temporary SQL setup login

For a fresh one-account installation, the setup wizard can create a dedicated temporary SQL login when the Windows account running setup is a SQL Server sysadmin and SQL authentication is enabled. After provisioning, it checks the permanent application connection and administrator state before removing the temporary login. An existing SQL administrator login supplied by the operator is never removed. If the wizard reports that cleanup is pending, contact the SQL administrator; do not assume the login was removed.

If setup is interrupted or cleanup cannot be confirmed, a DPAPI-protected `setup-managed-<id>.dpapi` receipt remains in the install's `.data\secrets` directory. Under the same Windows account used for setup, with SQL Server sysadmin access, run the installed `runtime\node.exe` with `scripts\windows\recover-managed-setup.mjs`, passing the absolute secrets directory and the 32-character receipt ID (without the filename prefix or extension). The recovery command verifies the SQL server, operator, login SID, sessions and database ownership before removal. Keep the receipt until removal succeeds; do not share its contents. Inspect SQL Server manually if those safeguards refuse cleanup.

For development validation, `scripts/mssql/test-managed-setup-isolated.mjs --run` requires a dedicated, empty local SQL Server named `INATTENDTEST`, mixed authentication, a Windows sysadmin and `INATTEND_TEST_SQL_PORT` set to that instance's TCP port. It checks both shared-memory and TCP connections identify the same local instance before doing any work. It runs a fresh setup and, after verifying the resulting identities, deletes only its generated database and application login. A failed run retains its protected evidence and prints the fixture database name for administrator inspection. Never use a production or shared instance for this test.
