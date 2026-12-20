# Manager dashboard, brand and 15,000-employee load check

The manager dashboard uses the shared approval summary for the KPI, preview, sidebar and bell. Its compact preview displays the oldest requests, category filters, scope labels and decision dialogs. The previous mismatch arose from indicators counting different categories and direct-team versus all-assigned scopes; the backend regression now checks a six-request summary and badge/notice counts. Browser-level confirmation of all indicators remains pending.

The dashboard combines shift coverage and actions below the compact direct-team table, uses a bounded upcoming-leave query, shows the next company-wide or applicable optional/restricted site holiday, and replaces the lower workspace cards with a five-row Team Pulse. Leave administrators can open the existing request-on-behalf form; other managers cannot. Manager-initiated shift swaps remain disabled because the existing workflow requires employee initiation and colleague consent. Mandatory holidays remain company-wide in the current schema. The preview only filters the five oldest displayed approval items; its link opens the complete inbox.

The Time-Arc navbar, sign-in, onboarding, favicon, PWA icons, print preview and generated payslip PDF were updated. Heatmap and analytics use the matrix mark, and the site kiosk uses the chevron. Invoice and email marks have not been changed. PWA PNGs are generated from the same vector geometry using `scripts/generate-brand-icons.ps1`. The production build contains Inter `.woff2` only.

## Load check

Run `node scripts/load-heatmap-15000.js` for an isolated in-memory SQLite probe. The latest run created 15,000 employees across three sites and 630,000 weekday IN/OUT punches in November 2026, then issued four heatmap reads concurrently from four distinct authenticated accounts. Ordinary pages returned in 1.5 and 2.0 seconds; full-scope text search took 10.0 seconds and exception scan 17.3 seconds, compared with about 70 seconds for each before the latest changes. All four returned HTTP 200 and expected totals. This is one synthetic run, not a p95 measurement or a guarantee of production capacity. More varied punch times, writes, role mixes and PostgreSQL/SQL Server workloads remain to be tested.

An unindexed correlated employment-overlap query was replaced with set-based SQL without schema changes. Heatmap time formatters and site-local day boundaries are reused, text search filters identity and hierarchy before fetching attendance evidence, filtered scans avoid unnecessary presentation work, and each batch yields to the event loop so ordinary requests can complete while scans run. The long full-scope filters still do not meet the desired responsiveness for a 15,000-person organization; a database-backed or materialized outcome/search strategy and production-engine load testing remain necessary.

## Files changed in this pass

- `server/heatmap.js`, `server/modules/heatmap/batchedExceptions.js`, `server/self-service.js`
- `src/dashboards/ManagerDashboard.tsx`, `src/dashboards/ManagerApprovalPreview.tsx`
- `src/features/ExtendedTeamHeatmap.tsx`, `src/features/heatmap/HeatmapMatrixTable.tsx`, `src/features/AnalyticsDashboard.tsx`, `src/features/SiteKiosk.tsx`, `src/features/Auth.tsx`, `src/features/onboarding/SetupDraft.tsx`
- `src/components/Layout.tsx`, `src/components/PayslipModal.tsx`, `src/components/brand/InAttendLogo.tsx`, `src/components/brand/HeatmapMatrixMark.tsx`, `src/components/brand/PortalChevronMark.tsx`
- `src/main.tsx`, `src/fonts.css`, `src/styles.css`, `index.html`
- `public/icon.svg`, `public/favicon.svg`, `public/manifest.webmanifest`, `public/sw.js`, `public/pwa-192x192.png`, `public/pwa-512x512.png`, `public/pwa-maskable-512x512.png`, `public/apple-touch-icon.png`
- `scripts/generate-brand-icons.ps1`, `scripts/load-heatmap-15000.js`, `tests/manager-approval-summary.test.js`, `tests/wave1-pagination.test.js`

No existing file was removed. All newly created helper/component files in this pass are below 210 lines. Migration 0068 remains deferred; no Hindi functionality was added.
