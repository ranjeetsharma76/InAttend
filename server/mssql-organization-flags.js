import {isDeepStrictEqual} from 'node:util';
import {invalidateFlagsCache,loadMergedModuleFlags,toLegacyFeatures} from './modules/flags/flagsCache.js';

// One organization. Shared-login inventories may have multiple companies.
export async function configureOrganizationFlags(db, mode) {
  if (!mode) return db;
  const ids = db.configuredCompanyIds?.();
  if (mode !== 'organization_v1' || db.provider !== 'mssql' || !db.trustedTenantRouting || !ids?.length || (!db.singleIdentityRouting && ids.length !== 1))
    throw new Error('Organization flags require one trusted SQL Server company.');
  const scopedTransaction = (user, work) => db.scopedTransaction(user, q => work((sql, args) => {
    if (/\btenant_module_flags\b/i.test(sql)) {
      if (!/^\s*(SELECT|INSERT|UPDATE)\b/i.test(sql) || /;|--|\/\*/.test(sql))
        throw new Error('Unsupported organization flag statement.');
      sql = sql.replace(/\btenant_module_flags\b/gi,'inattend_single_org_module_flags');
    }
    return q(sql,args);
  }));
  let organization;
  for(const company of ids){
  const identity = {company_id:company,companies:ids};
  const tenant=await db.resolveTrustedCompanyTenant(identity);
  if(!tenant || (organization && organization!==tenant))throw Error('Expected one active organization.');
  identity.tenant_id=tenant;
  if(!organization)await db.scopedTransaction(identity, async q => {
    const rows = await q('SELECT COUNT(*) AS n FROM dbo.tenant_module_flags');
    if (rows.length !== 1 || rows[0].n !== 0) throw new Error('Reconcile legacy module flags before switching storage.');
  });
  organization=tenant;
  await scopedTransaction(identity, async q => {
    const rows = await q('SELECT data FROM dbo.company_settings WHERE company_id=?',[company]);
    const settings = rows.length ? JSON.parse(rows[0].data) : {};
    if (rows.length > 1 || !settings || typeof settings !== 'object' || Array.isArray(settings))
      throw new Error('Review existing company settings.');
    const counts = await q('SELECT COUNT(*) AS n FROM inattend_single_org_module_flags WHERE tenant_id=? AND (company_id IS NULL OR company_id=?)',[tenant,company]);
    invalidateFlagsCache(tenant,company);
    if (!Object.hasOwn(settings,'features')) return;
    try {
      const {leave,payrollMode,setupMode,modules} = toLegacyFeatures(await loadMergedModuleFlags(q,tenant,company));
      if (!(counts[0]?.n > 0) || !isDeepStrictEqual(settings.features,{leave,payrollMode,setupMode,modules}))
        throw new Error('Reconcile existing company features before switching storage.');
    } finally { invalidateFlagsCache(tenant,company); }
  });
  }
  return {...db, scopedTransaction};
}
