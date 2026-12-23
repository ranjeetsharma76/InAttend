# Single SQL identity transition

The requested model uses one application SQL login for one InAttend installation. Users continue to sign in to InAttend individually. Company access is enforced by application authorization and company-scoped queries; a shared SQL login can access whatever the login itself is granted, so it does not provide a database-enforced boundary between companies. No RLS is used.

## Windows demo installation

Use the [fresh Windows installer](HOME.md) with `-SingleLogin` for the P17 demo. It requires no permanent SQL setup account. The temporary migration login is removed before the shared login is used. The service reads the connection from an ACL-restricted environment file. Protect the installation folder and the staging copy. The optional browser wizard below uses a different credential mechanism. Existing three-account installations require an explicit transition and a tested rollback. An ordinary application upgrade does not change accounts.

## Implemented foundation

- `createSingleIdentityCompanyResolver` routes authorized company identities through the same SQL connection configuration and keeps a validated company inventory.
- The production entry point accepts explicit one-login settings. The installer can provision the account on a newly created database when started with `INATTEND_EXPERIMENTAL_SINGLE_SQL_SETUP=1` and `INATTEND_SQL_SECRET_DIR` set to an existing, access-controlled absolute Windows directory. Setup and the service must run under the same Windows identity for DPAPI CurrentUser; normal setup retains the previous configuration. This option remains experimental until the work below is complete.
- Migrations 0136–0141 add tenant lookup, company enrollment, scoped role and manager revocation, offboarding cleanup and bounded expired-session pruning for shared-login transactions. These do not create a database-enforced tenant boundary; the application checks user authorization. Mapping and connection operations, company and organization archive/restore, history and quarantine reads, inbound sync, and sealed export generation/recording have shared-login paths. Organization-wide archive and restore require a company-wide System Administrator role in every enrolled company.
- The configured initial company anchors the organization. The application refreshes its company inventory from active tenant memberships and excludes unassigned or other-tenant companies. An authorized HR administrator can create and enroll a company in the same transaction.
- The reviewed fresh-install grant plan removes schema writes, UPDATE on selected append-only histories, and obsolete company/person integration and session/offboarding procedure grants. Some remaining legacy procedures and broad table permissions still need review; see [SINGLE_SQL_IDENTITY_GRANTS.md](SINGLE_SQL_IDENTITY_GRANTS.md).
- Shared-login device credentials use a non-authenticating tombstone on revocation and are rotated in a transaction. Offboarding disables the linked account and uses a scoped procedure for role and mapping cleanup. The cleanup requires the target account's home company to match the offboarding company.
- Shared-login MFA disable and administrator reset clear the stored secret and recovery codes without a runtime DELETE grant. The setup wizard reports which SQL account model is configured, and checks the DPAPI directory before database creation.
- Service startup supports recovery of a signed, encrypted SQL credential capsule under its Windows identity; see [SINGLE_SQL_SERVICE_RECOVERY.md](SINGLE_SQL_SERVICE_RECOVERY.md).
- Unit tests cover routing, company membership, company-specific connection pools, malformed configuration and grant-plan validation.

## Remaining production qualification

1. Exercise the complete quarantine retry route with real import changes and test a multi-company browser switch. The P17 rehearsal uses HTTP calls to the production application and SQL Server. It covers membership, switching, separate records, cleanup, mapping archive and restore, and restart.
2. Complete the review of indirect permissions and all application queries. The disposable test checks runtime roles, direct DELETE, DDL, and selected audit/history UPDATE permissions, but does not prove every transitive procedure effect.
3. Test recovery on another host. The P17 office deployment uses a Windows service with restricted configuration. Test DPAPI recovery separately if using the wizard instead.

The dedicated routing fixture exercises two synthetic companies, inventory refresh, company and organization archive/restore, valid employee creation and exit, session invalidation, a quarantined SFTP row, retry/dismissal and duplicate detection, a sealed export, authorization failures, and cleanup. It explicitly confirms the shared SQL login itself can read both companies. The setup fixture's `--real-create` mode exercises actual installer database creation and migrations, DPAPI storage, restricted account, production entry point, enrollment and switching, role and session revocation, sign-in and logout. Neither fixture covers every workflow or may target an existing application database.

The packaged Windows secret store has also been tested with a synthetic credential under the current Windows identity, including retrieval, ciphertext-at-rest and overwrite refusal. A read-only check using the home application's SQL identity confirmed that employee DELETE, audit and migration-table UPDATE, CREATE TABLE, ALTER ANY USER and ALTER ANY LOGIN were denied. An attempted fresh `--real-create` fixture stopped at its safety preflight because the home SQL database had active sessions; this attempt did not verify a new database installation or an off-host/service-identity recovery.
