// Experimental disposable-test prototype; not connected to application startup.
// Callers must pass a server-authenticated and authorized company identity.
import {authorizedCompanyScope} from '../../server/db-tenant-scope.js';

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function createCompanyDatabaseRouter(entries, open) {
  if (!Array.isArray(entries) || entries.length < 1 || typeof open !== 'function') throw new Error('Invalid company database configuration.');
  const companies = new Map(), targets = new Set(), logins = new Set();
  for (const entry of entries) {
    const {companyId, server, database, login} = entry || {};
    if (![companyId,server,database,login].every(x=>typeof x==='string' && x.trim()===x && x.length>0) || !uuid.test(companyId)) throw new Error('Invalid company database configuration.');
    const id=companyId.toLowerCase(), target=JSON.stringify([server.toLowerCase(),database.toLowerCase()]), principal=JSON.stringify([server.toLowerCase(),login.toLowerCase()]);
    if (companies.has(id) || targets.has(target) || logins.has(principal)) throw new Error('Company databases and logins must be distinct.');
    companies.set(id, {...entry});targets.add(target);logins.add(principal);
  }
  return async (identity, work) => {
    const companyId=authorizedCompanyScope(identity).toLowerCase();
    const entry=companies.get(companyId);
    if (!entry || typeof work !== 'function') throw new Error('No authorized company database is configured.');
    const db=await open(entry);
    try {
      const rows=await db.query("SELECT CONVERT(nvarchar(128),SERVERPROPERTY('ServerName')) AS server_name, DB_NAME() AS database_name, ORIGINAL_LOGIN() AS login_name, company_id FROM dbo.inattend_database_identity");
      if (rows.length!==1 || String(rows[0].server_name).toLowerCase()!==entry.server.toLowerCase() || String(rows[0].database_name).toLowerCase()!==entry.database.toLowerCase() ||
          String(rows[0].login_name).toLowerCase()!==entry.login.toLowerCase() || String(rows[0].company_id).toLowerCase()!==companyId)
        throw new Error('Company database identity verification failed.');
      return await work(db);
    } finally { await db.close(); }
  };
}
