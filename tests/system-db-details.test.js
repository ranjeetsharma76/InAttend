import test from 'node:test';
import assert from 'node:assert/strict';
import { readSafeDatabaseDetails } from '../server/system-db-details.js';

test('readSafeDatabaseDetails parses ADO.NET strings and never leaks passwords', async () => {
  const prev = {
    DATABASE_URL: process.env.DATABASE_URL,
    INATTEND_BOOTSTRAP_DATABASE_URL: process.env.INATTEND_BOOTSTRAP_DATABASE_URL,
    INATTEND_COMPANY_DB_URLS: process.env.INATTEND_COMPANY_DB_URLS,
  };
  try {
    process.env.DATABASE_URL = 'Server=localhost,1433;Database=inattend_E;User Id=inattend_e_run;Password=SECRET_RUN_PW;Encrypt=true;TrustServerCertificate=true;';
    process.env.INATTEND_BOOTSTRAP_DATABASE_URL = 'Server=localhost,1433;Database=inattend_E;User Id=inattend_e_boot;Password=SECRET_BOOT_PW;Encrypt=true;TrustServerCertificate=true;';
    process.env.INATTEND_COMPANY_DB_URLS = JSON.stringify({
      '11111111-1111-4111-8111-111111111111': 'Server=localhost,1433;Database=inattend_E;User Id=inattend_e_co1;Password=SECRET_CO1_PW;Encrypt=true;TrustServerCertificate=true;',
    });

    const out = await readSafeDatabaseDetails(
      { provider: 'mssql', trustedTenantRouting: true },
      async sql => {
        if (sql.includes('security_policies')) return [{ rls_n: 0 }];
        if (sql.includes('recovery_model_desc')) return [{ recovery_model_desc: 'FULL' }];
        if (sql.includes("type = 'D'")) return [{ backup_finish_date: '2026-12-22T01:00:00Z', size_mb: 12.5 }];
        if (sql.includes("type = 'L'")) return [];
        return [];
      }
    );
    const json = JSON.stringify(out);
    assert.ok(!json.includes('SECRET_RUN_PW'));
    assert.ok(!json.includes('SECRET_BOOT_PW'));
    assert.ok(!json.includes('SECRET_CO1_PW'));
    assert.equal(out.databaseName, 'inattend_E');
    assert.equal(out.identities.bootstrapLogin, 'inattend_e_boot');
    assert.equal(out.identities.runtimeLogin, 'inattend_e_run');
    assert.equal(out.identities.companyLogins[0].login, 'inattend_e_co1');
    assert.equal(out.recoveryModel, 'FULL');
    assert.equal(out.rlsPolicies, 0);
    assert.equal(out.mssqlBackup.accessible, true);
    assert.equal(out.mssqlBackup.lastBackupSizeMb, 12.5);
  } finally {
    for (const [k, v] of Object.entries(prev)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
});
