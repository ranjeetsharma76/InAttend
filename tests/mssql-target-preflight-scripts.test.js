import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';

test('verify-target-tls.ps1 defaults to DRY-RUN without touching SQL Server', () => {
  const out = execFileSync(
    'powershell',
    ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', 'scripts/mssql/verify-target-tls.ps1', '-Server', 'nonexistent.invalid,1433', '-Database', 'fake_db'],
    { encoding: 'utf8' },
  );
  assert.match(out, /^DRY-RUN:/);
  assert.match(out, /Pass -Execute/);
});

test('verify-target-backup-plan.ps1 defaults to DRY-RUN without touching SQL Server', () => {
  const out = execFileSync(
    'powershell',
    ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', 'scripts/mssql/verify-target-backup-plan.ps1', '-Server', 'nonexistent.invalid,1433', '-Database', 'fake_db'],
    { encoding: 'utf8' },
  );
  assert.match(out, /^DRY-RUN:/);
  assert.match(out, /CHECKSUM/);
  assert.match(out, /Pass -Execute/);
});
