import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ALLOWED_DELETE_FILES = new Set([
  'batchImportRoutes.js', // Tier 2: gated at 409 on mssql (maintenance-only rollback)
  'bulkShiftRoutes.js',   // Tier 3: blocked on deferred migration 0068
]);

function walkJs(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walkJs(full, out);
    else if (entry.isFile() && entry.name.endsWith('.js')) out.push(full);
  }
  return out;
}

function isGuardedForMssql(lines, idx) {
  const windowStart = Math.max(0, idx - 12);
  const ctx = lines.slice(windowStart, idx + 1).join('\n');
  if (/provider\s*===\s*'mssql'/.test(ctx)) return true;
  if (/provider\s*!==\s*'mssql'/.test(ctx)) return true;
  if (/provider\s*===\s*'sqlite'/.test(ctx)) return true;
  if (/provider\s*!==\s*'sqlite'/.test(ctx)) return true;
  return false;
}

test('server runtime contains zero unguarded DELETE FROM statements for mssql', () => {
  const serverDir = path.resolve(import.meta.dirname, '..', 'server');
  const files = walkJs(serverDir);
  const violations = [];
  for (const file of files) {
    const base = path.basename(file);
    if (ALLOWED_DELETE_FILES.has(base)) continue;
    const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (/^\s*\/\//.test(line)) continue;
      if (!/\bDELETE\s+FROM\s+/i.test(line)) continue;
      if (!isGuardedForMssql(lines, i)) {
        violations.push(`${path.relative(serverDir, file)}:${i + 1}: ${line.trim()}`);
      }
    }
  }
  assert.deepEqual(
    violations,
    [],
    `Found unguarded DELETE FROM statement(s) that would break zero-DELETE mssql runtime:\n${violations.join('\n')}`,
  );
});
