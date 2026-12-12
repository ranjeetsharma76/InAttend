# InAttend reference audit (12 December 2026)

Audited against `reference/InAttend_Standalone_Product_Design_and_Implementation.docx`, `reference/InAttend_Landing_Page_Dashboard_Specification.docx` and the supplied AssetPlus / Indozuki Hub design screenshots. Classification follows the directive in section 17: Complete, Partial, Missing, Enhancement required, Blocked.

## Verdict

The backend foundation is sound and matches the specification's principles: organization-scoped queries, append-only punch evidence, audited writes, authenticated and replay-safe device ingestion, setup-key bootstrap, scrypt passwords, no fabricated values. The **frontend did not follow the references**: it was a generic sidebar admin console plus a separate self-service page, with no workspace selector, no Attendance/Leave tabs, no role dashboards, no themes and no attention centre. That part has now been rebuilt (see "Changed in this pass").

The larger risk is **data-model and permission decisions that are cheap to change now and expensive later**. They are listed first below.

## Foundation decisions: status

| # | Issue | Status (12 Dec 2026, pass 2) |
|---|---|---|
| 1 | Single `users.role`; System Admin had full HR access | **Done.** `role_assignments` + permission catalog in `server/access.js`. Every route checks a named permission (`can('people.write')`, …). HR Admin, Attendance Admin and System Admin are separate; System Admin has no people, attendance or leave data. Existing admins were migrated to all three roles, so nobody lost access. The last System Admin cannot be revoked. |
| 2 | One company per user | **Done.** Users may hold roles in several companies; the client sends `X-Company-Id` and the server rejects companies without an assignment. Header company switcher; last company is restored. `role_assignments.site_id` exists but site-restricted roles are **not yet enforced**, so the API does not create them. |
| 3 | No sites or organization masters | **Done.** `sites` (with time zone) and configurable `org_masters` (department, designation, cost centre, employment type, team) with codes, parents and active/inactive status. Every company gets a default site, so simple mode needs no setup. |
| 4 | No employment spans | **Done.** `employments` and effective-dated `employee_assignments`. Transfer closes the current assignment and opens a new one; separation (on or after the last working day) ends eligibility and self-service access while keeping punches, leave and history; rehire opens a new span for the same person. Future-dated separation is refused until a scheduled-job service exists. |
| 5 | Single leave pool | **Done.** `leave_types` + running `leave_ledger` (opening, credit, accrual, adjustment, debit, reversal, lapse) with idempotency keys. Submission checks available = balance − pending; approval debits; employee withdrawal/cancellation and admin cancellation reverse exactly what was debited. Monthly/yearly accrual (re-runnable) and year-end lapse above the carry-forward limit (completed years only). The old pool became a General leave type with its history copied; untyped API requests keep the old behaviour. Not yet: half days, accrual proration, encashment, maker-checker adjustments, leave years other than January–December. |
| 6 | Unmapped/rejected device events discarded | **Done.** `device_event_log` stores every event received with a valid credential. Unmapped events are held (HTTP 202) and processed after mapping with their original time; rejected events can be dismissed with a reason; retries and conflicting reuses are counted on the original row. Dashboard shows held, rejected and duplicate counts. Heartbeat/online status is still not tracked. |
| 7 | No company settings/feature flags | **Done (foundation).** Company Settings: Leave on/off (enforced on every leave API and hidden in the UI; refused while requests are pending), payroll mode per company (only Attendance only is selectable until a payroll module exists), Simple/Advanced setup preset. Changes need a reason and are kept in a change history and the audit log. |
| 8 | Long single-line route handlers | Open. New modules (`access.js`, `organization.js`, `dashboards.js`, `preferences.js`) use readable multi-line handlers. |
| 9 | Audit events lack before/after data | Open. |

### Role catalog

| Role | Permissions |
|---|---|
| HR Administrator | people.read/write, org.read/write, access.employees, attendance.read, leave.read/admin, company.configure |
| Attendance Administrator | people.read, org.read, attendance.read/write, devices.manage, leave.read/admin |
| System Administrator | system.read, access.admins, settings.org |
| Manager | team endpoints for direct reports (reporting line scope) |

Workspaces follow permissions: HR Workspace, Attendance Admin, System Administration, plus My Workspace and Manager Workspace. A workspace is UI context only.

## Feature gap matrix

| Area | Status | Evidence / notes |
|---|---|---|
| Setup, sign-in, sessions, password change | Complete (dev scope) | `app.js` setup/login, tests. No MFA, password recovery or account lockout lifecycle (Missing). |
| Tenant isolation (company) | Complete | All queries filter `company_id`; cross-company tests exist. Site isolation: Missing (no sites). |
| People directory, Employee 360, join/transfer/separate/rehire | Partial | Effective-dated history done. No profile edit, Excel import, documents or external sync yet. |
| Accounts, manager role, reporting lines | Partial | Not effective-dated; no delegation; single level. |
| Organization masters, multi-company | Complete (foundation) | Sites, masters, companies. Site-scoped roles pending. |
| Punch evidence, manual and web punch | Complete | Append-only with audit. No adjustment/regularization records. |
| Device gateway ingestion and mapping | Partial | Authenticated, idempotent, full event log with held/rejected queue. No heartbeat, clock drift or offline gateway; no physical hardware tested. |
| Shifts, rosters, attendance policy, late/absent, OT, comp-off, WFH, on-duty, regularization | Missing | Preview-only shift calculation. Dashboards show these as "Not tracked" rather than inventing values. |
| Leave requests, approvals, holidays, optional holidays | Complete (basic) | Manager and admin decisions with reasons. No cancellation/withdrawal. |
| Leave types, accrual, carry-forward, cancellation | Complete (foundation) | See item 5. Encashment and half days missing. |
| Period close, sealed outputs, payroll modes | Missing | Payroll hand-off is a tested function only; Payroll navigation is now hidden because it is not enabled (Std §10). |
| Reports and exports | Missing | |
| Schema migrations | **Added** | Versioned runner (`schema_migrations`); existing databases upgrade in place. |
| Backup/restore, job scheduler, MFA, SSO | Missing | Reported honestly on the System Health page. |

## Landing page coverage (Landing spec §8 and §11)

| Dashboard | Before | Now |
|---|---|---|
| My Workspace · Attendance | Table + two buttons | Live punch card (evidence-based, adapts to weekly off/holiday/leave), month KPIs, interactive calendar with day dialog, attention centre, quick actions, upcoming, recent punches |
| My Workspace · Leave | Form + table | Balance KPIs and ring, pending vs. approved, Apply Leave dialog, recent requests, upcoming, ledger link |
| Manager · Attendance | Raw team punch table | Team KPIs (no-punch distinguished from absent), Action Centre, team status, full-month heatmap |
| Manager · Leave | Inline approve/reject table | Pending approvals with review dialog, 7/30-day outlook, team leave calendar, history |
| HR & Attendance Admin · Attendance | Counts of 2 lists | Workforce KPIs, setup/exception centre, punch intake by source, device ingestion, closing readiness |
| HR & Attendance Admin · Leave | — | Pending/aging, holiday requests, tracked balances, calendar readiness, capability status |
| System Administration | Missing | App/database/schema/session/audit health, security alerts (e.g. setup key still set), migrations |
| Dashboard personalization | Partial | Display & Grid Preferences dialog (8 palettes, mode, sidebar, landing workspace, density, page size, exception highlighting, Indian/international numbers, org default and reset). Widget show/hide/order UI not built yet. |
| Separate HR vs Attendance Admin workspaces | — | Done: HR Workspace and Attendance Admin share the operations dashboard widgets, filtered by permission. |

Values the application does not track are returned as `null` by the API and shown as "Not tracked", never as zero (Landing §11, §17).

## Design reference compliance

Applied from the screenshots: navy top bar with brand, workspace selector (Indozuki "Active workspace" pattern with descriptions), company and date chips, Ctrl+K search, notifications, dark-mode toggle and profile menu with appearance; collapsible navy sidebar with section captions; breadcrumb with "As of" date; KPI strips with uppercase labels and monospace values; compact searchable tables; pill tabs; popup dialogs for add/record/review workflows; split sign-in screen.

Applied from the specification: Attendance and Leave as the primary tabs on every dashboard, teal as the default palette plus blue, indigo and orange, Light/Dark/System, compact/comfortable density, dynamic Needs Your Attention that disappears when empty, functional quick actions only, drill-down KPIs, deep links and back navigation (hash routes), responsive mobile layout with punch first.

Deliberate deviation: the spec says to avoid unnecessary global side drawers. The persistent, collapsible sidebar follows the screenshots and is not a drawer on desktop; on mobile it becomes a drawer because there is no room for it.

## Changed in this pass

- Backend: `server/database.js` migration runner; `server/preferences.js`; `server/dashboards.js` (`/api/self/today`, `/api/self/days`, `/api/self/calendar`, `/api/self/upcoming-holidays`, `/api/team/overview`, `/api/team/days`, `/api/dashboard/operations`, `/api/system/health`); `tests/dashboards.test.js`. All read-only, company-scoped and permission-checked; existing routes unchanged.
- Frontend: new shell (`components/Layout.tsx`), widget kit (`components/ui.tsx`, `MonthCalendar.tsx`), role dashboards (`dashboards/`), admin pages (`pages/AdminPages.tsx`), personal/manager pages (`features/SelfService.tsx`), `features/ApplyLeave.tsx`, `lib/` (router, workspaces, preferences, time), new `styles.css` and sign-in screen. Existing feature panels (Leave, balances, holidays, accounts, devices, shift preview) are reused unchanged apart from Leave accepting an initial tab.
- Verified: type-check, production build, 8/8 tests, upgrade of an existing SQLite database, and browser screenshots of every workspace on desktop and mobile, light and dark.

## Pass 2 changes

- Migrations 3 (`role_assignments`, with back-fill from existing admins and managers) and 4 (sites, masters, employments, assignments, company settings, two indexes; back-fills a Main site and one employment per existing employee). Verified on a database created by the original code.
- `server/access.js`, `server/organization.js`; all existing routes moved to named permissions; `/api/me` returns permissions and authorized companies.
- Frontend: permission-based workspaces, Organization page, People directory with site/department/designation and Employee 360 dialog, Accounts & Reporting page, Administrator Roles page, company switcher, Display & Grid Preferences (from the supplied design), pager and exception highlighting.
- Tests: `tests/organization.test.js` (role separation, lockout guard, company isolation, masters, transfer/separation/rehire, org defaults). 9/9 pass.

## Pass 3 changes

- Migrations 5 (`device_event_log`, back-filled from existing device events) and 6 (`leave_types`, `leave_ledger`, `leave_requests.leave_type_id`; old pool and its history copied to a General leave type). Verified on a database from the original code (ledger total equals the old pool) and on a version 4 database.
- `server/device-events.js` replaces the inline ingestion route; `server/company-settings.js`; `server/leave-balances.js` rewritten around the ledger.
- Contract change: an unmapped `deviceEmployeeCode` now returns 202 (held) instead of 404. `docs/DEVICE_GATEWAY.md` updated.
- Frontend: Leave admin tabs (Requests with cancel, Leave types, Balances matrix with adjustments, Accrual & year-end, Calendar, Optional holidays), leave type in Apply Leave with available balance, withdraw/cancel for employees, balance cards by type, manager decision context (balance and overlapping team leave), Devices event log with Process/Dismiss, Company Settings page, Simple/Advanced presets, Leave hidden everywhere when switched off.
- Tests: `tests/leave-devices-features.test.js`. 10/10 pass.

## Next candidates

Shift and attendance-policy engine (Present/Late/Absent, overtime), regularization/WFH/on-duty requests, period closing with sealed outputs, half-day leave and proration, device heartbeat and the offline gateway, maker-checker for balance adjustments, MFA and backup/restore.
