# Production readiness review

Status: **not ready for a multi-tenant PostgreSQL or SQL Server production launch**. A single-tenant SQLite pilot would still require the deployment and operational safeguards below; the available tests do not establish a production service-level objective.

Follow-up: migration 0075 stages device and site sign-off guards for PostgreSQL and SQL Server; the SQL Server disposable probe exercises representative cases. PostgreSQL live verification and other network-engine protections remain pending. The legacy punch list now returns selfie presence only, and SQL Server duplicate-key responses map to HTTP 409.

This review checks representative code paths and local tests. It is not a penetration test, a complete proof of tenant isolation, a payroll compliance certification, or a live PostgreSQL deployment review.

## Verified readiness-tool correction

`server/modules/attendance/tenantDataReadiness.js` separates `dataChecksClean` from schema blockers and explicitly lists checks it does not perform. The legacy `fk_tmf_tenant` blocker is reported even for empty tables. `scripts/inspect-tenant-data.js --strict` fails when data or schema blockers exist. A clean row-level assessment is not authorization to enable RLS.

## Release blockers

1. **Database isolation is staged, not enabled.** Application-wide RLS and least-privilege runtime grants have not been deployed or tested. Authentication/bootstrap discovery, system jobs, device paths and hard-delete workflows need a separately verified privilege design. See `docs/TENANT_ISOLATION_ROLLOUT.md` and `docs/RLS_AND_RECONCILIATION_PLAN.md`.
2. **Tenant data cannot yet be safely rekeyed.** The local preview assessment found 22 shared legacy module-flag rows, one company-owned row without a tenant membership, and one shared audit row. The existing module-flag foreign key references `companies(id)`. Explicit ownership, collision handling, preservation of audit records, an additive paired migration and a tested rollback are required. No data was changed in this review.
3. **Critical network-database workflows are deliberately gated.** Examples include site-scoped access (`server/access.js:75`), leave writes (`server/app.js:188`), payroll reconciliation (`server/payroll-reconciliation.js:10`), evidence snapshots (`server/payroll-drafts.js:11`), manager on-behalf requests (`server/modules/attendance/managerOnBehalf.js:23`) and roster conflict resolution (`server/modules/onboarding/weeklyOffResolutionRoutes.js:13`). Port each workflow and its concurrency/period protections before removing its gate.
4. **PostgreSQL has not been tested live.** Verify migrations, trusted principal binding, FORCE RLS, grants, rollbacks, pooled connection reuse and real requests/jobs against a disposable PostgreSQL server. The local SQL Server probe uses a disposable database and contains a test-only on-behalf gate bypass; it is not application-wide parity.
5. **Network-engine immutability is incomplete.** SQLite-only guards include device binding/review and site-signoff protections in `server/database.js:193` and `:202`; matching protections require paired additive migrations and live cross-engine tests. Existing later roster/sealed guards do not establish coverage of every protected table.
6. **Financial arithmetic requires review.** `server/salary-payroll.js:20` uses JavaScript floating-point numbers and rounding for money. Inventory payroll, statutory, leave and arrears calculations; adopt an exact decimal or integer-minor-unit contract with rounding rules and independently checked examples before relying on payroll outputs.

## High-priority engineering and operations

- `server/db-tenant-scope.js:57` opens an isolated SQL Server pool per scoped transaction; `server/database.js:736` creates a PostgreSQL pool per company without explicit pool bounds. Offboarding and heatmap fan out to many transactions. Add bounded connection management and measure live 15,000-employee, concurrent-user workloads before setting capacity claims.
- `server/security.js:6` uses synchronous scrypt. Benchmark concurrent login and move password verification to a bounded asynchronous worker strategy without weakening password parameters or breaking existing hashes.
- `server/index.js:191` starts graceful shutdown but calls `closeAllConnections` immediately and has a 2.5-second deadline. Implement draining with an explicit grace period and test in-flight writes and shutdown behavior.
- Rate limits, module caches and multiple scheduled jobs are process-local (`server/app.js`, `server/modules/flags/flagsCache.js`, `server/index.js:128`). Multi-replica deployments need coordinated job ownership, shared or otherwise enforced limits, and cross-instance configuration invalidation. Digest claims include idempotency controls, but that does not prove all jobs are duplicate-safe.
- Production TLS depends on proxy trust and `req.secure` (`server/app.js:120`, `:132`). Test actual proxy topology, forwarded-header trust, secure cookies and HSTS. The CSP currently lacks frame-ancestors and includes unsafe-inline (`server/app.js:153`); decide and test the embedding policy. Document production origin settings and remove the setup key after onboarding.
- `server/app.js:336` still returns `selfie_data` in a legacy punch list; receipt and selfie blobs also remain in operational tables (`server/database.js:314`, `:319`). Remove blobs from list responses, use authorized on-demand retrieval, and plan durable, access-controlled storage and retention.
- SQL Server duplicate-key error numbers 2601/2627 are absent from the current HTTP conflict mapping (`server/app.js:565`); add provider-specific tests before changing it. MySQL is advertised in `.env.example` but lacks the documented PostgreSQL/SQL Server migration and RLS rollout; do not present it as production-ready without parity verification.
- Define backup ownership, encryption, off-host retention, point-in-time recovery where supported, restore drills, monitoring and incident handling. SQLite restore verification is not a substitute for network-database recovery testing.

## Verification performed

- `npx tsc --noEmit`: passed.
- `npm run build`: passed.
- `npm test`: 162 passed, 0 failed.
- `npm audit --omit=dev --audit-level=low`: 0 reported vulnerabilities at review time.
- `node scripts/verify-mssql-onbehalf.mjs`: passed on a disposable local SQL Server database; includes a test-only provider-gate bypass and does not establish production parity.
- Tenant readiness assessment was read-only. Live PostgreSQL, network load, multi-replica delivery, restore drills and external penetration testing were not performed in this review.

## Recommended sequence

1. Choose and document the intended deployment topology, identity model and company-to-tenant ownership.
2. Close the high-impact production safety and operational gaps; remove unsupported provider claims and improve monitoring.
3. Reconcile tenant data with an approved mapping and tested rollback; port and verify source locks and workflows for each chosen database engine.
4. Enable policies incrementally in isolated environments with restricted principals, then test complete request, export, job and recovery flows.
5. Run representative concurrency and 15,000-employee network-database load tests, security review and restore drills. Set go/no-go thresholds before a production rollout.
