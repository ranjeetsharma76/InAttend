import {assertTrustedTenantAccess,resolveSingleIdentityTenant} from './db-trusted-tenant.js';
import {sharedCompanyQuery} from './mssql-single-cleanup.js';

// Scoped transactions are an opt-in foundation. Existing database queries are not yet RLS-enforced.
// The caller must pass server-resolved authorization, never request parameters directly.
export function authorizedCompanyScope(identity) {
  const company = identity?.company_id;
  if (typeof company !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(company) ||
      !Array.isArray(identity?.companies) || !identity.companies.includes(company)) {
    throw new Error('Verified company authorization is required for scoped database access.');
  }
  return company;
}

// Tenant resolution is intentionally performed through a separate internal
// transaction; ordinary application work must always carry the resolved tenant.
export function requireTrustedTenantForTransactions(transaction,enabled){
  if(typeof transaction!=='function')throw new Error('Scoped transaction is required.');
  return async(identity,fn)=>{
    if(enabled&&(typeof identity?.tenant_id!=='string'||!identity.tenant_id.trim()))
      throw new Error('Verified tenant identity is required for scoped database access.');
    return transaction(identity,fn);
  };
}

// Scrub session scope both before and after the transaction. SET LOCAL alone
// would restore any older session value when the transaction ends.
export async function withPostgresCompanyScope(pool, identity, fn) {
  const company = authorizedCompanyScope(identity);
  const connection = await pool.connect();
  let begun = false;
  let discard = false;
  let cleanAtCheckout = false;
  const clearScope = () => connection.query("SELECT set_config('inattend.company_id', '', false)");
  const verifyScope = async () => {
    const result = await connection.query("SELECT current_setting('inattend.company_id', true) AS company_id");
    if (String(result.rows?.[0]?.company_id || '').toLowerCase() !== company.toLowerCase()) {
      throw new Error('Database company scope changed during the transaction.');
    }
  };
  try {
    await clearScope(); cleanAtCheckout = true;
    await connection.query('BEGIN'); begun = true;
    await connection.query("SELECT set_config('inattend.company_id', $1, true)", [company]);
    await verifyScope();
    const result = await fn(connection);
    await verifyScope();
    await connection.query('COMMIT'); begun = false;
    return result;
  } catch (error) {
    if (!cleanAtCheckout) discard = true;
    if (begun) {
      try { await connection.query('ROLLBACK'); }
      catch { discard = true; }
    }
    throw error;
  } finally {
    if (!discard) { try { await clearScope(); } catch { discard = true; } }
    connection.release(discard ? true : undefined);
  }
}

// SESSION_CONTEXT is not transactional. Mark the scope read-only for the lifetime
// of the connection. When poolFor is supplied, the pool is strictly keyed per
// (config, company) and reused with an idempotent @read_only=1 binding check;
// otherwise an isolated pool is created and closed on every path.
export async function withMssqlCompanyScope(config, identity, fn, driver, poolFor) {
  const company = authorizedCompanyScope(identity);
  const sql = driver || (await import('mssql')).default;
  const pooled = typeof poolFor === 'function';
  const pool = pooled ? await poolFor(config, company) : new sql.ConnectionPool(config);
  let tx, begun = false;
  const setContext = value => new sql.Request(tx).input('companyId', value.toLowerCase())
    .query(pooled
      ? "DECLARE @cur NVARCHAR(64)=CONVERT(NVARCHAR(64),SESSION_CONTEXT(N'inattend.company_id')); IF @cur IS NULL EXEC sys.sp_set_session_context @key=N'inattend.company_id', @value=@companyId, @read_only=1; ELSE IF LOWER(@cur)<>LOWER(@companyId) THROW 51000,'Pooled SQL Server connection has mismatched company scope.',1;"
      : "EXEC sys.sp_set_session_context @key=N'inattend.company_id', @value=@companyId, @read_only=1");
  try {
    if (!pooled) await pool.connect();
    tx = new sql.Transaction(pool);
    await tx.begin(); begun = true;
    await setContext(company);
    const result = await fn(tx);
    await tx.commit(); begun = false;
    return result;
  } catch (error) {
    if (begun) {
      try { await tx.rollback(); } catch {}
    }
    throw error;
  } finally {
    if (!pooled) await pool.close();
  }
}

// Expose the same query callback contract as database.transaction, while
// binding authorization and SQL execution to the very same connection.
export function createScopedTransaction({provider,transaction,execute,pool,connectionConfig,driver,resolveCompanyConnection,postgresPoolFor,mssqlPoolFor,singleIdentityRouting=false}) {
  return async (identity,fn) => {
    const company=authorizedCompanyScope(identity);
    if(provider==='sqlite'){
      if(identity.tenant_id!==undefined)throw new Error('Trusted tenant access requires a network database principal.');
      return transaction(fn);
    }
    const scopedConfig=resolveCompanyConnection?.(identity);
    if(identity.tenant_id!==undefined&&!scopedConfig)throw new Error('Trusted tenant access requires a configured company principal.');
    const run=async connection=>{
      const query=(sql,args=[])=>execute(connection,sql,args);
      // An explicitly configured company login must be provisioned by the database
      // administrator. A matching session setting alone is not a trusted identity.
      if(scopedConfig&&!singleIdentityRouting){
        const sql=provider==='postgres'
          ? 'SELECT public.inattend_company_scope_authorized(?) AS authorized'
          : 'SELECT permitted AS authorized FROM dbo.inattend_company_scope_authorized(?)';
        const rows=await query(sql,[company]);
        if(rows.length!==1||![true,1].includes(rows[0]?.authorized))throw new Error('Database principal is not authorized for this company.');
      }
      if(identity.tenant_id!==undefined){
        if(singleIdentityRouting){
          const tenant=await resolveSingleIdentityTenant(query,company);
          if(typeof identity.tenant_id!=='string'||tenant.toLowerCase()!==identity.tenant_id.toLowerCase())throw new Error('Company tenant does not match the verified tenant.');
        }else await assertTrustedTenantAccess(query,provider,identity.tenant_id);
      }
      return fn(singleIdentityRouting?sharedCompanyQuery(query,company):query);
    };
    if(provider==='postgres')return withPostgresCompanyScope(scopedConfig?postgresPoolFor(scopedConfig):pool,identity,
      run);
    if(provider==='mssql')return withMssqlCompanyScope(scopedConfig||connectionConfig,identity,
      run,driver,mssqlPoolFor);
    throw new Error('Company-scoped transactions are not supported by this provider.');
  };
}
