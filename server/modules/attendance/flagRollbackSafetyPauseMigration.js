import { readFileSync } from 'node:fs';

// This migration only removes access; it does not replace the unsafe procedure.
export const flagRollbackSafetyPauseMigration = {
  version: 106,
  name: 'pause_flag_rollback',
  statements: [],
  async run(q, provider) {
    if (!['mssql', 'postgres'].includes(provider)) return;
    const sql = readFileSync(new URL(`../../../migrations/${provider}/0106_pause_flag_rollback.sql`, import.meta.url), 'utf8');
    await q(sql);
  },
};
