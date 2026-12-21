// SQL Server "standalone" deployment mode (opt-in with INATTEND_MSSQL_STANDALONE=1).
//
// Experimental standalone mode runs SQL Server with the same trust model as the SQLite build:
// one application identity, company isolation enforced by the application layer,
// no per-company database logins and no row-level security policies. It is meant
// for a single organization installing InAttend on its own SQL Server.
//
// It is not production-approved; production still requires trusted tenant routing.
export function mssqlStandaloneMode(env = process.env) {
  return String(env.INATTEND_MSSQL_STANDALONE || '').trim() === '1';
}

export function assertMssqlStandaloneConfig({ provider, standalone, trustedTenantRouting, companyConnections }) {
  if (!standalone) return;
  if (provider !== 'mssql') {
    throw new Error('INATTEND_MSSQL_STANDALONE=1 applies only to DB_PROVIDER=mssql.');
  }
  if (trustedTenantRouting || String(companyConnections || '').trim()) {
    throw new Error('INATTEND_MSSQL_STANDALONE=1 cannot be combined with INATTEND_TRUSTED_TENANT_ROUTING or INATTEND_COMPANY_DB_URLS. Use one deployment model.');
  }
  throw new Error('INATTEND_MSSQL_STANDALONE=1 is disabled; use the secure SQL Server configuration.');
}
