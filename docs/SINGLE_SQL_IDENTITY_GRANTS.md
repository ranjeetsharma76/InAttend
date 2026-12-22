# Shared SQL identity grant review

The application login is shared across companies. It has access to many application tables, so company isolation depends on server authorization and correctly scoped queries. No RLS is used. This review does not establish a database-enforced company boundary.

For a fresh one-login installation, the grant plan rejects direct DELETE and DDL entries, excludes writes to the migration ledger and UPDATE on identified append-only histories, and omits the old company/person integration procedures and superseded session/offboarding procedures. The SQL Server fixture checks effective role membership, server and database administration, DELETE on visible tables, and UPDATE on the migration ledger and selected audit/history objects.

The following explicitly granted procedures rely on same-owner SQL ownership chaining. Their effects must be considered even though the login has no direct DELETE permission:

| Procedure | Effect | Checks in the procedure |
| --- | --- | --- |
| `inattend_single_identity_tenant_lookup` | Reads active tenant membership. | Transaction and matching company context. |
| `inattend_single_identity_enroll_company` | Inserts a company-to-tenant membership. | Transaction, matching source company context and active source membership. The server authorizes the person. |
| `inattend_single_identity_revoke_role` | Deletes a company role assignment. | Transaction, company context, active session, administrator roles and last-administrator protection. |
| `inattend_single_identity_offboard_cleanup` | Deletes current-company role grants and optionally employee-device mappings. | Transaction, company context, active session, offboarding case, actor permissions, employee/account binding and last-administrator protection. |
| `inattend_single_identity_prune_sessions` | Deletes at most 500 already-expired company sessions. | Transaction, matching company context and a cutoff clamped to SQL Server's current time when clocks differ slightly. |
| `inattend_single_identity_revoke_manager` | Deletes a manager's current-company role assignment and role grant. | Transaction, company context, active session, company-wide HR administrator role and target account in the company. |

The login retains legacy discovery procedure grants. The plan continues to grant broad SELECT, INSERT and UPDATE permissions needed by existing application workflows. Some remaining workflows still expect the old per-company SQL principal and do not work in one-login mode. An exhaustive transitive review of those permissions, every stored procedure and every application query has not been completed. Existing installations must not assume their grants have changed merely because the fresh-install plan changed.
