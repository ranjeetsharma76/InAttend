# Recover the SQL credential under the Windows service identity

The one-login installer uses DPAPI CurrentUser. A credential stored by an interactive Windows account cannot be read by `NT SERVICE\InAttend`. The service startup can restore a signed, encrypted recovery capsule into a protected directory while running as its own identity. Do not put the SQL connection string or passwords in the configuration file.

1. Export the SQL secret using `scripts/windows/recover-org-secret.mjs export` and the existing recovery configuration format. Preserve the capsule off host together with the recipient private key and the independently trusted signer fingerprint.
2. Provision the recipient certificate's private key in the service identity's CurrentUser `My` certificate store. Create a local secret directory whose write permissions are limited to the service identity, SYSTEM and Administrators. The service must be able to create files there.
3. Configure the service's `.env.mssql` with the existing `INATTEND_SQL_SECRET_REF`, and set `INATTEND_SQL_SECRET_DIR_B64` to the UTF-8 base64 encoding of that service directory. Set `INATTEND_SQL_RECOVERY_CONFIG` to an absolute local path to an access-controlled JSON file. Only the service identity, SYSTEM and Administrators may have write access to that file or its immediate directory.
4. The JSON file must contain `reference`, `secretDirectory`, `backupPath`, `recipientFingerprint` and `signerFingerprint`. The reference and directory must exactly match the service environment. The backup path must point to the signed, encrypted capsule; both fingerprints are SHA-256 certificate fingerprints.
5. On service startup, the application first attempts its normal DPAPI lookup. If unavailable, it verifies the recovery configuration's write permissions and restores the capsule under the service identity, then verifies that the credential can be read. A pre-existing protected secret is never overwritten.

The current-user DPAPI and signed/encrypted restore path is covered by local automated tests, including startup in a separate process with an initially empty protected store. A synthetic recovery drill also passed under a temporary `NT SERVICE\InAttend` identity on the home computer. The actual deployment's certificate permissions and a restore on another host still need a deployment-specific drill.

## Disposable service-identity test

On a Windows computer **without an existing InAttend service**, install the release's production dependencies and open an elevated Windows PowerShell window in the extracted release. Then run:

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\scripts\windows\test-service-identity.ps1
```

The test creates a temporary service named `InAttend` under `NT SERVICE\InAttend`, runs the existing DPAPI and signed recovery tests with synthetic credentials and certificates, and removes the service after verifying its executable and identity. It does not read or change the home database or the real SQL credential. Test output is retained in the printed, access-controlled folder under `C:\ProgramData` for review. The script refuses to replace an existing `InAttend` service; if a cleanup ownership check fails, it leaves the service for administrator inspection. A failure can indicate missing certificate access, a profile or filesystem permission problem; inspect the output before making changes. This test does not replace recovery on a second host or provisioning the actual deployment's certificates.

The application invokes its bundled Windows recovery helpers with a process-only PowerShell execution-policy setting because a service identity may otherwise default to Restricted. It does not change machine or user policy; Windows Group Policy can still prevent the scripts from running. Keep the installed application and helper scripts in a protected, administrator-controlled directory.

An initial drill reached `NT SERVICE\InAttend` but its recovery tests failed because the identity's default PowerShell policy blocked the helper scripts. The helper invocation was updated and the recovery tests passed under the current user with a Restricted process policy. An administrator then reran the disposable service drill and reported its success message; the temporary service's removal was independently confirmed. The detailed output remains in an administrator-restricted evidence directory and was not read by the development session. This used synthetic certificates and credentials, not the eventual deployment's recovery material.
