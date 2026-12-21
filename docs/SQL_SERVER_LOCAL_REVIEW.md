# Local SQL Server review

This is a focused review of the standalone installation changes and the SQL Server state observed on the local machine. It is not a complete application-wide compatibility certification or production approval.

## Observed

- The `InAttend` database is online. Its migration ledger reports version 112, with 0068 absent. The two 0112 sealed-request triggers are enabled, and their definitions match the current migration file. These are catalog checks, not proof of all workflow behavior.
- No SQL Server row-level security policies were listed in that database, and `inattend_app` belongs to `db_owner`. The standalone implementation relies on application filtering and grants the runtime broad database permissions. This conflicts with the required database-enforced tenant isolation and least-privilege runtime model.
- The previous standalone changes allowed production startup without trusted tenant routing and opened SQL Server site-scoped writes, comp-off, encashment, weekly-off conflict resolution and import rollback without the required restricted-principal and concurrency verification. The production startup gate and these workflow restrictions have been restored. The running process may retain previously loaded code until restarted.
- The old standalone installer reused an existing `.env.mssql` while accepting separate target arguments and provisioned a `db_owner` application login. It has been paused before provisioning; the companion manual SQL provisioning script is also blocked. The safe stop was tested, but a replacement least-privilege installer has not been implemented or verified.
- The backup script uses a unique managed filename, `NOINIT`, and no automatic pruning by default. Two disposable backups passed `RESTORE VERIFYONLY`, and an existing marker backup remained unchanged. A full restore and access-control review remain outstanding.
- The reported successful user-interface walkthrough in the supplied transcript is useful historical context but does not independently establish all routes, database security, recovery, concurrency or deployment readiness. Those claims have not been re-run against the populated database in this review.

## Work remaining

1. Design and verify a local installer with distinct migration, bootstrap and least-privilege runtime identities; implement and verify database-enforced isolation and safe reruns against a disposable SQL Server. Avoid adopting an existing database based only on its name or a separate environment file.
2. Complete comp-off and encashment end-to-end coverage through the production application gate, with production-equivalent grants and the approved isolation architecture. The production routes stay closed.
3. Finish the other blocked workflows, external anchor integration, target-copy recovery drill and remaining go-live checks. Keep 0068 deferred and Hindi out of scope.
4. Verify backups with a full restore and access controls. Inventory the test data and changed permissions in the existing database before any cleanup. The legacy cleanup script is paused because it could stop unrelated application processes and terminate sessions based on names alone.

The disposable fixture identified the handler's earlier HTTP 500 as a missing `SELECT` grant on `active_shift_rosters`, before the 0112 trigger executed. The fixture stages a view-only grant after verifying the view definition and base-table RLS; no production grant was applied. A narrowly scoped 0112 error translation was added. A subsequent disposable exercise passed concurrent API replay, payload conflicts, real login and session authentication, sealed and open periods, date checks, company isolation and ledger checks using restricted identities, and reported zero leftovers. It tested the handlers on an isolated server while the application gate remained closed. The owner subsequently stated that RLS is not the company's chosen approach; the approved isolation architecture must be resolved before further deployment work.

All SQL Server startup environments now require trusted routing and reject an unverifiable or privileged runtime identity; the guided setup remains SQLite-only. These checks do not independently establish the bootstrap identity's permissions or complete production readiness. The currently running process retains its already-loaded code until a separately approved restart.
