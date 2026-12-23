# Directory and heatmap pagination status

## Implemented

- `/api/directory` uses database counts and bounded, deterministic SQL pages. `/api/directory/options` provides scoped, searchable minimal employee options, including selected-ID hydration. `/api/directory/summary` supplies scoped aggregate counts without loading the employee population. These are application-level access checks, not database RLS.
- Payroll arrears, payroll policy, asset assignment, and dated-roster assignment now use the searchable employee picker. The organization overview and the HR directory overview use scoped aggregate counts. The command palette already uses paginated directory search.
- The common heatmap path selects employees and counts in SQL before loading attendance and site history for the page. This includes full-admin flat scopes and manager/direct/extended reporting-tree scopes (up to 5,000 validated effective roots). Employment overlap, site and department are SQL filters. Page-specific coverage and rollups are labeled as such.
- Text, custom-field, shift and calculated exception filters use a two-pass scan of 100-person SQL-selected batches in these scopes, preserve hierarchy context, return exact matching totals, and export all matching batches. A visible 422 asks for narrower filters above 10,000 candidates. CSV uses the shared safe-cell encoder.
- The prior SQL Server OFFSET/FETCH check executed against a disposable SQL Server 2022 database. It was a SQL syntax smoke check, not full runtime or tenant-isolation verification. PostgreSQL was unavailable locally.

## Legacy callers and limits

- `/api/employees` remains as an explicit compatibility bridge: it returns the complete authorized array up to 2,000 rows, with `X-Total-Count` and `X-Truncated: false`; larger populations receive `409 PAYLOAD_TOO_LARGE`. It does not silently truncate.
- Remaining legacy array caller: `src/pages/AdminPages.tsx` (the leave balance matrix). Their dependent controls and overview calculations still need conversion to paginated queries and searchable selection before the bridge can be removed. Several now show explicit loading errors instead of implying an empty result; not every dependent view has been converted.
- Scopes that cannot use the SQL-selected path (including unusual hierarchy cases) retain the compatibility calculation with an explicit 1,800-employee guard; their computed filters and exports are not yet the requested bounded batch implementation. More than 5,000 effective manager roots returns a visible 422. The batched filtered path retains lightweight metadata for up to 10,000 candidates on the server.
- PostgreSQL/SQL Server RLS and trusted connection context are not wired into application queries; restricted-site access on non-SQLite engines remains fail-closed. Cross-engine runtime behavior of the new hierarchy and filtering paths has not been verified live.

No runtime DDL or schema migration was added. Migration 0068 and Hindi / `MOD_ESS_I18N` remain deferred.

## Follow-up: remaining callers and site heatmap

Account setup no longer loads the legacy employee list, and attendance outcomes, manual punches, the day inspector, shift preview, and leave-request entry use searchable scoped employee options. Leave administration loads the legacy list only for the balance matrix, which still derives its employee, site and department filters from that array. Site Workspace still loads the legacy array for its directory, dashboard counts, and payroll/device controls. These remaining consumers must be redesigned around SQL-filtered pages and server-side aggregates before the bridge can be removed safely.

Site-scoped flat heatmap views now use SQL counts and pages with site grants applied inside the employee selection, and derived filters reuse bounded scans. The scope remains limited to 500 site grants and 5,000 effective reporting roots; other unsupported hierarchy scopes still use the guarded compatibility path. A site authorization and CSV regression test covers the new path. Existing caveats about PostgreSQL and SQL Server live runtime and database-level RLS remain in effect.


## Further follow-up

Site device mapping, device-event review and payroll absence entry use searchable scoped employee options. Site attendance, devices and payroll no longer fetch the legacy employee array; the remaining Site Workspace people view still uses the guarded bridge. Leave balances and unusual heatmap scopes remain as described above. The separate `/access/directory` account setup endpoint also remains unpaginated.

Site Workspace home now uses scoped SQL aggregate headcount instead of the legacy array. Heatmap hierarchy selection supports up to 5,000 validated reporting roots without exceeding SQL Server's parameter limit; live cross-engine execution and large-root load testing remain pending.


Manager-scoped `/api/directory` and `/api/directory/options` now constrain the reporting tree in SQL instead of constructing an employee-ID array; an isolated SQLite test verifies 1,875 reports and exclusion of an unrelated employee. Live PostgreSQL and SQL Server execution of this new query remains unverified. The remaining legacy UI callers and heatmap compatibility scopes listed above are still pending.

Managers without an active linked reporting root now receive an empty SQL-paged heatmap scope, including direct, extended, department, and site views. An isolated regression test covers all four scopes. The Site Workspace people view, leave balance matrix and account setup directory remain unpaginated, and other exceptional heatmap fallback scopes remain pending.

Site Workspace people now uses SQL-paged directory results, scoped filter facets and a dedicated paginated CSV export with a 10,000-row explicit limit. PDF exports contain the current page. The leave balance matrix and separate account setup directory remain unpaginated; exceptional heatmap compatibility scopes remain pending. Live cross-engine verification of the new endpoints remains pending.


Administrator direct and extended views without a linked reporting root now select top-level reporting hierarchies using SQL pagination. SQLite regression coverage checks the direct hierarchy total and exclusions. The leave balance matrix, account setup directory, and remaining exceptional heatmap scopes are not yet migrated. Live PostgreSQL and SQL Server verification remains pending.

A company-scoped `/api/access/directory/paged` endpoint now supports SQL pagination, search and account/manager filters. SQLite tests check totals above 500 and manager-role denial. Account Setup still uses the legacy endpoint: global summary counts, manager and unlinked-account pickers, bulk selection, and exports must be migrated before switching the screen. The leave balance matrix and exceptional heatmap scopes remain pending. PostgreSQL and SQL Server runtime verification remains pending.

A company-wide `/api/leave/balances/paged` endpoint now returns SQL-paged employees and ledger totals for only that page. SQLite tests cover more than 500 employees, a site filter and denial to a site-only administrator. The existing leave-balance UI is not yet connected, and site-scoped pagination, full-filter export and aggregate KPIs remain to be built. Account Setup UI and exceptional heatmap scopes are also still pending; PostgreSQL and SQL Server execution is unverified.

The company-wide leave-balance matrix now uses `/api/leave/balances/paged`, scoped directory facets, SQL summary counts and server-generated all-matching CSV (up to 10,000 rows). PDF covers the current page. Site-only leave pagination is not yet supported by this endpoint. Account Setup remains on its legacy endpoint, and exceptional heatmap scopes remain pending. PostgreSQL and SQL Server runtime verification is pending.

Site-scoped leave balance pages, filtered summary and CSV now apply the historical site time-zone assignment scope before counting or returning rows on SQLite; Site Workspace uses the paginated matrix. SQLite tests cover another-site exclusion from rows, summary and export. Non-SQLite site-scoped access remains fail-closed. Account Setup UI and exceptional heatmap scopes remain pending; live PostgreSQL/SQL Server parity is unverified.

Account Setup now reads a SQL-paged table with scoped summary counts and separate manager/unlinked-account metadata. Selected rows are cleared when changing page; CSV exports all matching rows up to 10,000 and PDF covers the current page. Manager, outgoing-manager and unlinked-account option lists have an explicit 1,000-item guard and still require searchable pagination. Site-restricted reporting-tree heatmaps now apply site grants in their SQL selection; other exceptional fallback scopes and live PostgreSQL/SQL Server verification remain pending.

Account Setup manager, outgoing-manager and unlinked-account selectors now use searchable, scoped SQL pages; the former 1,000-option metadata guard has been removed. SQLite regression coverage includes 1,005 unlinked accounts and restricted-role denial. Heatmaps now retain SQL pagination when a custom-field key has no value. Computed-filter scans still return 422 above 10,000 candidates; root/site limits and non-SQLite site fail-closed behavior remain. Live PostgreSQL/SQL Server verification remains pending.

A SQL Server 2022 local temporary-table smoke check executed the hierarchy UNION and OFFSET/FETCH selection successfully, including company filtering. This is not full application runtime parity or RLS verification. No local PostgreSQL service or pg_isready was available; live PostgreSQL execution remains pending. Heatmap computed scans retain the visible 10,000-candidate guard, and large root/site limits remain.

Indirect WFH/On-Duty and regularization approval uses a bounded L1–L4 company-scoped reporting-tree predicate, including active delegations; corresponding summary, list, single and bulk decision paths share that scope. Other approval categories retain their existing scope rules. The request-list endpoints still have 100/150-row limits. SQL Server 2022 temporary-table testing verified representative hierarchy UNION SQL; this is not full application runtime parity. PostgreSQL was not listening on local port 5432. The heatmap's 10,000 computed-scan, 5,000-root and 500-site explicit guards remain.

The paginated leave-balance endpoint has now been exercised through the application on SQL Server using disposable restores of the home database and the single application identity. Checks covered company-wide pagination and site filters, site-restricted rows and low-balance totals, CSV export, exclusion of the other site, and denial to an employee without leave permission. A simulated Asia/Kolkata assignment transition immediately before and at local midnight and at the following UTC midnight verified both site administrators' visibility and the company view, filters and exports. The company view now uses the same site-local assignment resolution on SQLite and SQL Server as the site-restricted view; if the assignment is ambiguous or unavailable, the employee remains visible company-wide without a site. Fixtures were removed afterward. The SQLite site-local boundary and scoped-ledger regression tests also passed. PostgreSQL and other time zones or date-boundary scenarios remain unverified.

Additional SQL Server fixtures verified a legacy site with only a future time-zone history entry falls back to the site's base zone, a New York assignment transition after the daylight-saving fall-back, and a cross-zone transition where overlapping local dates make the assignment ambiguous. In the ambiguous case, site-restricted pages and exports exclude the employee, while the company view shows the employee without a site. These checks used simulated dates in disposable restores; they do not establish PostgreSQL parity.

Manager-scoped directory reads were exercised through the application using the single application identity on a disposable SQL Server restore. The checks covered nested reports, pagination, option hydration, summary and CSV, exclusion of unrelated employees, delegation and revocation, and an inactive linked manager. Directory scope now requires an active linked employee, and missing or inactive links produce empty responses in the appropriate format for the requested endpoint. The fixture was removed; PostgreSQL and the previously described large-root SQL Server cases remain unverified.
