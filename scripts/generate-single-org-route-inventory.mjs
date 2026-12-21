// Deterministic static route-to-database-permission inventory for Phase 1 single-org SQL Server.
// Scans server/ source files without connecting to any database or modifying application state.
// Output:
//   docs/single-org-route-inventory.json
//   docs/SQL_SERVER_SINGLE_ORG_ROUTE_INVENTORY.md
import { readdirSync, readFileSync, writeFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { SINGLE_ORG_WORKFLOW_GRANTS, SINGLE_ORG_BOOTSTRAP_EXECUTE } from './lib/mssql-single-org-grant-candidate.mjs';
import { SINGLE_ORG_UNSCOPED_LEGACY_CLEANUP } from '../server/mssql-single-org-legacy-cleanup.js';

const ROOT = process.cwd();
const SERVER_DIR = join(ROOT, 'server');
const ROUTE_RE = /\b(?:app|router)\.(get|post|put|patch|delete)\(\s*(['"`])(\/api\/[^'"`]+)\2/g;
const SQL_TABLE_RE = /\b(?:FROM|JOIN|INTO|UPDATE)\s+(?:dbo\.)?\[?([a-z][a-z0-9_]{2,})\]?/gi;
const PROC_RE = /\bEXEC\s+(?:dbo\.)?\[?([a-z][a-z0-9_]{2,})\]?/gi;

const IGNORED_WORDS = new Set([
  'select', 'where', 'values', 'set', 'dual', 'json', 'deleted', 'inserted', 'openjson',
  'null', 'true', 'false', 'and', 'not', 'exists', 'case', 'when', 'then', 'else', 'end',
  'lateral', 'unnest', 'generate_series', 'excluded', 'sys', 'information_schema', 'dbo',
  'the', 'this', 'two', 'use', 'its', 'basic', 'source', 'import', 'for', 'with', 'from',
  'into', 'all', 'any', 'only', 'each', 'both', 'more', 'most', 'such', 'same', 'last',
]);

const KNOWN_TABLES = new Set([
  ...SINGLE_ORG_WORKFLOW_GRANTS.SELECT,
  ...SINGLE_ORG_WORKFLOW_GRANTS.INSERT,
  ...SINGLE_ORG_WORKFLOW_GRANTS.UPDATE,
].map(s => s.toLowerCase()));
const KNOWN_RUNTIME_PROCS = new Set(SINGLE_ORG_WORKFLOW_GRANTS.EXECUTE.map(s => s.toLowerCase()));
const KNOWN_BOOT_PROCS = new Set(SINGLE_ORG_BOOTSTRAP_EXECUTE.map(s => s.toLowerCase()));
const LEGACY_CLEANUP = new Set(SINGLE_ORG_UNSCOPED_LEGACY_CLEANUP.map(s => s.toLowerCase()));

function walk(dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    const st = statSync(full);
    if (st.isDirectory()) out.push(...walk(full));
    else if (name.endsWith('.js') || name.endsWith('.mjs')) out.push(full);
  }
  return out.sort();
}

function classifyGate(method, path, snippet) {
  if (/requireMssqlClosed|409.*SQL Server|not (?:yet )?verified for SQL Server|SQLite only|canAtSite\(/.test(snippet)) {
    if (/0068/.test(snippet) || /weekly-off-(?:cancel|reschedule)/.test(path)) return 'gated_0068_deferred';
    if (/canAtSite\(/.test(snippet)) return 'gated_site_only_write';
    return 'gated_409_unverified';
  }
  if (/\/api\/setup/.test(path)) return 'setup_only_bootstrap';
  if (/\/api\/backup|\/api\/admin\/wal/.test(path)) return 'sqlite_only';
  if (/\/api\/org\/companies/.test(path) && method === 'POST') return 'gated_trusted_routing_409';
  if (/\/comp-off|\/encashment|\/swaps\/direct|\/imports\/.*\/rollback/.test(path)) return 'gated_409_unverified';
  if (/\/api\/health|\/api\/status/.test(path)) return 'open_public_status';
  return 'needs_runtime_evidence_or_open';
}

function detectIdentities(path, snippet) {
  const ids = [];
  if (/\/api\/(?:login|logout|forgot-password|reset-password|setup|status|health)/.test(path) || /discover\(/.test(snippet)) {
    ids.push('bootstrap');
  }
  if (/\/api\/(?:audit|admin\/readiness|admin\/isolation)/.test(path)) ids.push('audit');
  if (/schemaMode|migrate-database/.test(snippet)) ids.push('migration');
  if (!/\/api\/health/.test(path)) ids.push('runtime');
  return [...new Set(ids)];
}

const files = walk(SERVER_DIR);
const routes = [];
for (const file of files) {
  const rel = relative(ROOT, file).replace(/\\/g, '/');
  const src = readFileSync(file, 'utf8');
  const matches = [...src.matchAll(ROUTE_RE)];
  for (let i = 0; i < matches.length; i++) {
    const m = matches[i];
    const method = m[1].toUpperCase();
    const path = m[3];
    const start = m.index;
    const end = i + 1 < matches.length ? matches[i + 1].index : src.length;
    const rawSnippet = src.slice(start, end);
    const snippet = rawSnippet.replace(/\/\/.*$/gm, '');
    const tables = new Set();
    const procs = new Set();
    let tm;
    SQL_TABLE_RE.lastIndex = 0;
    while ((tm = SQL_TABLE_RE.exec(snippet))) {
      const name = tm[1].toLowerCase();
      if (!IGNORED_WORDS.has(name) && !name.startsWith('inattend_company_discover_')) tables.add(name);
    }
    let pm;
    PROC_RE.lastIndex = 0;
    while ((pm = PROC_RE.exec(snippet))) {
      const pname = pm[1].toLowerCase();
      if (!IGNORED_WORDS.has(pname)) procs.add(pname);
    }

    const tableList = [...tables].sort();
    const procList = [...procs].sort();
    const unreviewedTables = tableList.filter(t => !KNOWN_TABLES.has(t));
    const unreviewedProcs = procList.filter(p => !KNOWN_RUNTIME_PROCS.has(p) && !KNOWN_BOOT_PROCS.has(p));
    const legacyCleanupRefs = procList.filter(p => LEGACY_CLEANUP.has(p));
    const gate = classifyGate(method, path, snippet);
    const identities = detectIdentities(path, snippet);
    const hasAuth = /\bauth\b|requireAuth|deviceAuth/.test(snippet);
    const line = src.slice(0, start).split(/\r?\n/).length;

    routes.push({
      method,
      path,
      file: rel,
      line,
      auth: hasAuth,
      identities,
      gate,
      tables: tableList,
      procedures: procList,
      unreviewedTables,
      unreviewedProcs,
      legacyCleanupRefs,
      evidenceStatus:
        legacyCleanupRefs.length > 0 ? 'blocked_legacy_cleanup_proc'
          : (unreviewedTables.length === 0 && unreviewedProcs.length === 0) ? 'covered_by_grant_candidate'
            : 'unreviewed_dependencies',
    });
  }
}

routes.sort((a, b) => a.path.localeCompare(b.path) || a.method.localeCompare(b.method) || a.file.localeCompare(b.file));

const summary = {
  generatedBy: 'scripts/generate-single-org-route-inventory.mjs',
  scope: 'Phase 1 single-organization SQL Server 2022 (no RLS, no Azure, no 0068)',
  totalRoutes: routes.length,
  byEvidenceStatus: routes.reduce((acc, r) => { acc[r.evidenceStatus] = (acc[r.evidenceStatus] || 0) + 1; return acc; }, {}),
  byGate: routes.reduce((acc, r) => { acc[r.gate] = (acc[r.gate] || 0) + 1; return acc; }, {}),
  uniqueUnreviewedTables: [...new Set(routes.flatMap(r => r.unreviewedTables))].sort(),
  uniqueUnreviewedProcs: [...new Set(routes.flatMap(r => r.unreviewedProcs))].sort(),
  legacyCleanupRefs: [...new Set(routes.flatMap(r => r.legacyCleanupRefs))].sort(),
};

writeFileSync(join(ROOT, 'docs/single-org-route-inventory.json'), JSON.stringify({ summary, routes }, null, 2) + '\n', 'utf8');

const md = [
  '# Phase 1 Single-Organization SQL Server Route-to-Permission Inventory',
  '',
  '> Generated statically by `node scripts/generate-single-org-route-inventory.mjs`. Textual dependency matches are review clues — **not** production authorization or grant approval. Do not grant runtime access to any unreviewed or legacy cleanup object without route-by-route verification.',
  '',
  '## Summary',
  '',
  `- **Total routes scanned:** ${summary.totalRoutes}`,
  `- **Covered by current grant candidate:** ${summary.byEvidenceStatus.covered_by_grant_candidate || 0}`,
  `- **With unreviewed dependencies:** ${summary.byEvidenceStatus.unreviewed_dependencies || 0}`,
  `- **Referencing legacy cleanup procedures:** ${summary.byEvidenceStatus.blocked_legacy_cleanup_proc || 0}`,
  `- **Unique unreviewed tables/views:** ${summary.uniqueUnreviewedTables.length}`,
  `- **Unique unreviewed procedures:** ${summary.uniqueUnreviewedProcs.length}`,
  '',
  '### Routes by Gate Classification',
  '',
  '| Gate Classification | Count |',
  '| --- | ---: |',
  ...Object.entries(summary.byGate).sort().map(([k, v]) => `| \`${k}\` | ${v} |`),
  '',
  '### Unreviewed Tables / Views Referenced by Routes',
  '',
  summary.uniqueUnreviewedTables.length
    ? summary.uniqueUnreviewedTables.map(t => `- \`dbo.${t}\``).join('\n')
    : '- None',
  '',
  '### Unreviewed Procedures Referenced by Routes',
  '',
  summary.uniqueUnreviewedProcs.length
    ? summary.uniqueUnreviewedProcs.map(p => `- \`dbo.${p}\``).join('\n')
    : '- None',
  '',
  '### Complete Route Inventory (Sample / Full Machine-Readable JSON)',
  '',
  'Full per-route machine-readable inventory: [single-org-route-inventory.json](single-org-route-inventory.json).',
  '',
  '| Method | Path | Identities | Gate | Evidence | Unreviewed Objects | Source |',
  '| --- | --- | --- | --- | --- | --- | --- |',
  ...routes.map(r => {
    const unrev = [...r.unreviewedTables, ...r.unreviewedProcs.map(p => `EXEC ${p}`)];
    const unrevStr = unrev.length ? unrev.slice(0, 4).join(', ') + (unrev.length > 4 ? ` (+${unrev.length - 4})` : '') : '—';
    return `| \`${r.method}\` | \`${r.path}\` | ${r.identities.join(', ')} | \`${r.gate}\` | \`${r.evidenceStatus}\` | ${unrevStr} | \`${r.file}:${r.line}\` |`;
  }),
  '',
].join('\n');

writeFileSync(join(ROOT, 'docs/SQL_SERVER_SINGLE_ORG_ROUTE_INVENTORY.md'), md, 'utf8');
console.log(JSON.stringify(summary, null, 2));
