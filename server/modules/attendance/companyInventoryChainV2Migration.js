import { readFileSync } from 'node:fs';

export const companyInventoryChainV2Migration = {
  version: 99,
  name: 'company_inventory_chain_v2',
  statements: [],
  async run(q, provider) {
    if (provider === 'mssql') {
      const sql = readFileSync(new URL('../../../migrations/mssql/0099_company_inventory_chain_v2.sql', import.meta.url), 'utf8');
      for (const batch of sql.split(/^\s*GO\s*$/im).map(s => s.trim()).filter(Boolean)) await q(batch);
      return;
    }
    if (provider === 'postgres') {
      const sql = readFileSync(new URL('../../../migrations/postgres/0099_company_inventory_chain_v2.sql', import.meta.url), 'utf8');
      await q(sql);
    }
  },
};
