// Groups docs/single-org-route-inventory.json by business module for DBA review.
// Pure local transform: never connects to a database or grants permissions.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = process.cwd();
const inv = JSON.parse(readFileSync(join(ROOT, 'docs/single-org-route-inventory.json'), 'utf8'));

function moduleOf(path) {
  if (/^\/api\/(?:leave|optional-holidays|self\/(?:leave|holidays|comp-off|encashment)|team\/(?:leave|holidays|comp-off))/.test(path)) return 'Leave & Holidays';
  if (/^\/api\/(?:payroll|salary|payslips|fnf|statutory|tax|lwf|pt)/.test(path)) return 'Payroll & Statutory';
  if (/^\/api\/(?:devices|kiosk|qr)/.test(path)) return 'Devices & Kiosk';
  if (/^\/api\/(?:attendance|punches|rosters|shifts|shift|overtime|regulariz|work-mode|team\/swaps|weekly-off|heatmap)/.test(path)) return 'Attendance & Shifts';
  if (/^\/api\/(?:imports|integrations|sftp|exports|backfill)/.test(path)) return 'Imports & Integrations';
  if (/^\/api\/(?:offboarding|onboarding|preboarding|assets|documents|letters)/.test(path)) return 'Lifecycle & Offboarding';
  if (/^\/api\/(?:org|employees|directory|users|roles|security|admin|audit|setup|login|logout|forgot-password|reset-password|me|status|health|alerts|digest|announcements|helpdesk|expenses|loans|contractors|workflows|policies|modules|backup)/.test(path)) return 'Org, Auth & Admin';
  return 'Other';
}

const groups = new Map();
for (const r of inv.routes) {
  const mod = moduleOf(r.path);
  if (!groups.has(mod)) {
    groups.set(mod, { routes: 0, covered: 0, unreviewed: 0, legacy: 0, gated: 0, tables: new Set(), procs: new Set(), legacyProcs: new Set() });
  }
  const g = groups.get(mod);
  g.routes++;
  if (r.evidenceStatus === 'covered_by_grant_candidate') g.covered++;
  else if (r.evidenceStatus === 'blocked_legacy_cleanup_proc') g.legacy++;
  else g.unreviewed++;
  if (r.gate.startsWith('gated_')) g.gated++;
  for (const t of r.unreviewedTables) g.tables.add(t);
  for (const p of r.unreviewedProcs) g.procs.add(p);
  for (const p of r.legacyCleanupRefs) g.legacyProcs.add(p);
}

const lines = [
  '# Phase 1 Single-Organization SQL Server — Module-by-Module Grant Matrix',
  '',
  '> Generated from [single-org-route-inventory.json](single-org-route-inventory.json). Review-only aid for DBA sign-off; **do not** grant any listed object automatically.',
  '',
  '| Module | Routes | Covered | Unreviewed Deps | Legacy Cleanup Refs | Gated (`409`) | Unreviewed Tables | Unreviewed Procs |',
  '| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |',
  ...[...groups.entries()].sort().map(([mod, g]) =>
    `| **${mod}** | ${g.routes} | ${g.covered} | ${g.unreviewed} | ${g.legacy} | ${g.gated} | ${g.tables.size} | ${g.procs.size} |`),
  '',
  '## Legacy Cleanup Procedures Requiring Scoped Replacements',
  '',
];

for (const [mod, g] of [...groups.entries()].sort()) {
  if (!g.legacyProcs.size) continue;
  lines.push(`### ${mod}`);
  lines.push(...[...g.legacyProcs].sort().map(p => `- \`dbo.${p}\``));
  lines.push('');
}

lines.push('## Unreviewed Tables by Module');
lines.push('');
for (const [mod, g] of [...groups.entries()].sort()) {
  if (!g.tables.size) continue;
  lines.push(`### ${mod} (${g.tables.size})`);
  lines.push([...g.tables].sort().map(t => `\`${t}\``).join(', '));
  lines.push('');
}

writeFileSync(join(ROOT, 'docs/SQL_SERVER_SINGLE_ORG_MODULE_MATRIX.md'), lines.join('\n') + '\n', 'utf8');
console.log(`Generated matrix for ${groups.size} modules (${inv.routes.length} routes).`);
