# Phase 1 archive and dependency review

Status: **source review and disposable procedure checks; implementation and release approval pending**. This review covers the 24 v116 cleanup procedures and their application callers. It does not establish a complete live database foreign-key inventory or certify production authorization. Keep all v116 runtime EXECUTE grants withheld.

## Priority 1: shared integration records

### External code mappings

`external_code_mappings` permits organization-wide rows (`company_id IS NULL`) as well as company overrides. The active mapping lookup in `server/modules/integrations/codeMappingsHelper.js` selects only `is_active=1`; company overrides take precedence over the shared mapping. Deactivating a company override may therefore make the shared mapping effective again, rather than leaving the code unmapped. Both import and sealed-export logic use the lookup, so a shared change can affect multiple companies. The unique indexes in `migrations/mssql/0061_batch4_sftp_code_mappings_exports.sql` also reserve an inactive mapping's key; a replacement must explicitly reactivate or revise the existing record, or use a separately reviewed schema design.

`POST`, `PUT` and `DELETE` in `codeMappingsRoutes.js` can affect shared records. `can('company.configure','people.write','payroll.prepare')` is an OR check (`server/access.js`), not a requirement for all permissions. The UPDATE path accepts an optional version and checks it before writing, but the UPDATE itself does not include that version in its WHERE clause. DELETE accepts no version, hard-deletes, and tests no dependencies. The v116 disposable test proved that a company SQL principal with EXECUTE can delete a shared row from its own tenant.

Recommended implementation: explicitly distinguish organization-level authorization from company authorization for **all** shared create/update/archive/restore operations; resolve authorization from trusted server-side identity rather than client scope. Archive transactionally with a required expected `row_version`, a conditional update, actor/reason/time audit and a defined idempotent retry contract. Check both shared and company override effects, preserve identifiers/history, and explicitly define reactivation and duplicate-key behavior. Test two companies with conflicting overrides, concurrent updates, rollback, unauthorized principals, and imports/exports before enabling the workflow. Existing active flags are not equivalent to an immutable archive record.

### Integration connections

`integration_connections` also supports tenant-wide rows. Inbound runs record `integration_sync_runs.connection_id`; outbound records use `sealed_export_runs.connection_id`. Migration 0061 adds those columns but does not define a foreign key to the connection, so hard deletion can leave history referencing a missing configuration. A connection can refer to `import_mapping_profiles` via `mapping_profile_id`; `resolveConnectionProfile` silently falls back to a default or inferred mapping if a saved profile is absent. Review the full deployed catalog and data before treating this source-level inventory as exhaustive.

Scheduled SFTP discovery filters `is_enabled=1` (`sftpSyncEngine.js`), but the manual `run-sync`, connection test, and outbound export paths fetch connections without an enabled check. Therefore setting `is_enabled=0` alone does not guarantee an archived connection is unusable. Already-running external transfers require a separate coordination/cancellation design; a database update alone cannot recall a transfer. Secrets and PGP references have retention and rotation implications.

`can('company.configure','system.read')` is an OR check even on mutation routes. The existing PUT version is optional and not used in its UPDATE predicate. DELETE has no version or dependency check. The fixture proved that a company principal with the v116 EXECUTE grant can delete an organization-wide connection in the same tenant. No such grant is approved by this review.

Recommended implementation: use an explicit organization-level capability for shared mutations; require conditional row-version checks; retain connection identity and run/export history. Design an archive state distinct from a temporary disabled state, make manual sync, tests, scheduling and export consistently reject archived connections, and protect against races with in-flight jobs. Define secret retention, restoration, and dependent profile/run behavior. Validate with concurrent archive/sync attempts and an actual restricted SQL login on a disposable database; do not send live files during testing.

## Remaining procedure groups

| Group | Existing behavior and dependencies | Recommended review outcome |
| --- | --- | --- |
| Device credentials and MFA | Credential rotation/revocation and MFA reset remove security material, not ordinary master data. Device site binding and revocation records and MFA recovery/audit must remain coherent. | Design a revocation/expiration lifecycle that promptly invalidates credentials without retaining usable secrets; prove transactional rotation, authorization, replay prevention, and audit retention. Do not simply retain active secret material to satisfy archive terminology. |
| Alert channels, rules and deliveries | Channel deletion deletes deliveries and rules first in one transaction; rule deletion directly removes a rule. | Preserve delivery evidence according to retention policy; disable/archive channels and rules; check in-flight deliveries and rollback. |
| Assets and events | Asset deletion blocks assigned assets but deletes their event history before the asset. | Preserve asset events and history; archive the asset with checks for assignments and open clearance/settlement dependencies. |
| Leave holidays and types | Holiday delete is a hard delete. Leave-type delete checks the ledger; other historical dependencies need catalog and source review. | Preserve historical calendar and leave evidence; test sealed periods, requests, balances and dependency races. |
| Import profiles | Delete has no connection dependency check; a connection referring to a deleted profile can fall back to another mapping. | Block or explicitly detach dependent connections, retain historical profile versions, and prevent silent fallback. |
| Sites, time zones and organization masters | Site deletion checks several dependencies and removes time-zone history; master deletion checks employee links for selected kinds. | Retain effective-dated history and inspect all foreign keys and non-FK references, including future and historical assignments and concurrent creation. |
| Reporting lines | Removing a manager deletes a reporting line. | Determine historical/effective-dated reporting requirements and preserve access-control history. |
| Payroll templates, components, slabs and salary templates | Some callers check references; slab replacement deletes all state rows then reinserts. | Preserve effective-dated historical values and sealed payroll evidence, and test concurrency and transactional rollback. |
| IP allowlist and announcements | Entries are hard-deleted; changes affect security/access or published history. | Disable/archive with audit and protect concurrent policy changes; validate the impact of removing the last required allowlist entry. |
| Shift masters | Checks active rosters before hard deletion. | Review historical and future roster references and sealed-period preservation, not just active rosters. |

## Implementation and verification order

1. Define organization-wide mutation authorization and a role-specific permission model. Do not infer organization authority from a company permission or from SQL EXECUTE alone.
2. Design archive state and restoration contracts, including versioning, audit, dependency checks, key uniqueness, and existing UI/API compatibility. Add paired, additive migrations only when needed; never change applied migration 0116.
3. Update all active readers, schedulers and manual execution/export paths together. Preserve transaction and in-flight operation semantics; do not claim background work is stopped until verified.
4. Run focused tests for each new behavior: two-company authorization, same-tenant shared rows, cross-tenant denial, actual records, stale versions, concurrent operations, rollback, dependent history and audit. Repeat with real restricted identities on a guarded disposable SQL Server database.
5. Review database-level isolation and actual effective grants on the target deployment. Fixture results and application predicates alone do not establish database-enforced tenant isolation. Only then decide whether any narrowly scoped replacement procedure requires EXECUTE.

## Interim implementation

The integration routes now reject organization-wide mapping and connection creation and modification until an independently provisioned organization-level authorization model exists. Hard deletion remains blocked. For SQLite only, company-owned records support archive and restore with an expected row version, required reason, transactional audit and append-only archive-event history. Restore preserves the prior enabled or active state. Shared records remain readable but cannot be changed or archived. Network-database archive operations remain closed. Manual sync, saved-connection testing and outbound export reject a connection observed as disabled; this does not cancel already-running transfers or establish an atomic barrier against concurrent disablement. The v116 procedures and existing SQL grants are unchanged; direct SQL access is not protected by these HTTP guards.

An existing integration end-to-end test still assumes that a company administrator can create organization-wide records and consequently fails under the interim boundary. Migration 0117 adds archive columns and an event table; SQLite enforces append-only archive events with triggers. The migration has run on a disposable SQL Server fixture, but SQL Server and PostgreSQL archive behavior, grants and database-level audit immutability are not certified. A production-ready implementation needs provisioned organization grants, audited/versioned organization-wide archive and restore, UI/API changes, and restricted-identity and concurrency tests before shared writes can be reopened.

Prior source and disposable evidence are summarized in [SQL_SERVER_V116_CLEANUP_REVIEW.md](SQL_SERVER_V116_CLEANUP_REVIEW.md).
