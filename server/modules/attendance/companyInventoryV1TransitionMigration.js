import { readFileSync } from 'node:fs';

export const companyInventoryV1TransitionMigration = {
  version: 100,
  name: 'company_inventory_v1_transition',
  statements: [],
  async run(q, provider) {
    if (provider === 'mssql') {
      const sql = readFileSync(new URL('../../../migrations/mssql/0100_company_inventory_v1_transition.sql', import.meta.url), 'utf8');
      for (const batch of sql.split(/^\s*GO\s*$/im).map(s => s.trim()).filter(Boolean)) await q(batch);
      return;
    }
    if (provider === 'postgres') {
      const sql = readFileSync(new URL('../../../migrations/postgres/0100_company_inventory_v1_transition.sql', import.meta.url), 'utf8');
      await q(sql);
    }
  },
};
