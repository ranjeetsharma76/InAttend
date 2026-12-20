import { readFileSync } from 'node:fs';

export const companyAttestationMigration = {
  version: 97,
  name: 'company_inventory_attestations',
  statements: [],
  async run(q, provider) {
    if (provider === 'mssql') {
      const sql = readFileSync(new URL('../../../migrations/mssql/0097_company_inventory_attestations.sql', import.meta.url), 'utf8');
      for (const batch of sql.split(/^\s*GO\s*$/im).map(s => s.trim()).filter(Boolean)) await q(batch);
      return;
    }
    if (provider === 'postgres') {
      const sql = readFileSync(new URL('../../../migrations/postgres/0097_company_inventory_attestations.sql', import.meta.url), 'utf8');
      await q(sql);
    }
  },
};
