import { readInstallState, resolveInstallStatePath } from './installation-lifecycle.js';

function parseConnSafe(raw) {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  if (/^mssql:\/\//i.test(raw)) {
    try {
      const u = new URL(raw);
      return {
        server: u.hostname || null,
        port: u.port ? Number(u.port) : 1433,
        database: decodeURIComponent(u.pathname.replace(/^\//, '')) || null,
        user: decodeURIComponent(u.username || '') || null,
        encrypt: u.searchParams.get('encrypt') !== 'false',
        trustServerCertificate: u.searchParams.get('trustServerCertificate') === 'true',
      };
    } catch {
      return null;
    }
  }
  const map = {};
  for (const part of raw.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    map[part.slice(0, idx).trim().toLowerCase()] = part.slice(idx + 1).trim();
  }
  const serverRaw = map.server || map['data source'] || '';
  const [host, portStr] = serverRaw.split(',');
  return {
    server: host || null,
    port: portStr ? Number(portStr) : 1433,
    database: map.database || map['initial catalog'] || null,
    user: map['user id'] || map.uid || null,
    encrypt: map.encrypt ? String(map.encrypt).toLowerCase() !== 'false' : true,
    trustServerCertificate: String(map.trustservercertificate || '').toLowerCase() === 'true',
  };
}

function parseCompanyLogins(raw) {
  if (!raw) return [];
  try {
    const obj = JSON.parse(raw);
    if (!obj || typeof obj !== 'object') return [];
    const logins = [];
    for (const [companyId, connStr] of Object.entries(obj)) {
      const parsed = parseConnSafe(String(connStr || ''));
      if (parsed?.user) logins.push({ companyId, login: parsed.user });
    }
    return logins;
  } catch {
    return [];
  }
}

export async function readSafeDatabaseDetails(db, scopedQuery) {
  const provider = db?.provider || 'sqlite';
  const installState = readInstallState(resolveInstallStatePath({ sqlitePath: db?.sqlitePath }));
  const lifecycle = installState ? {
    state: installState.lifecycleState || 'UNKNOWN',
    locked: ['COMPLETED', 'LOCKED'].includes(installState.lifecycleState),
    completedAt: installState.completedAt || null,
  } : { state: 'UNINITIALIZED', locked: false, completedAt: null };

  if (provider !== 'mssql') {
    return {
      provider,
      databaseName: db?.sqlitePath || null,
      server: 'local',
      port: null,
      encrypt: null,
      trustServerCertificate: null,
      trustedTenantRouting: Boolean(db?.trustedTenantRouting),
      identities: null,
      rlsPolicies: null,
      lifecycle,
      mssqlBackup: null,
    };
  }

  const runtime = parseConnSafe(process.env.DATABASE_URL);
  const boot = parseConnSafe(process.env.INATTEND_BOOTSTRAP_DATABASE_URL);
  const companyLogins = parseCompanyLogins(process.env.INATTEND_COMPANY_DB_URLS);

  let rlsPolicies = null;
  let recoveryModel = null;
  let backupAccessible = false;
  let lastFullBackupAt = null;
  let lastLogBackupAt = null;
  let lastBackupSizeMb = null;
  try {
    const meta = await scopedQuery(
      "SELECT COUNT(*) AS rls_n FROM sys.security_policies"
    );
    rlsPolicies = Number(meta[0]?.rls_n ?? 0);
  } catch {
    rlsPolicies = null;
  }
  try {
    const dbMeta = await scopedQuery(
      "SELECT recovery_model_desc FROM sys.databases WHERE database_id = DB_ID()"
    );
    recoveryModel = dbMeta[0]?.recovery_model_desc || null;
  } catch {
    recoveryModel = null;
  }
  try {
    const bk = await scopedQuery(
      "SELECT TOP 1 type, backup_finish_date, CAST(backup_size / 1048576.0 AS DECIMAL(12,2)) AS size_mb FROM msdb.dbo.backupset WHERE database_name = DB_NAME() AND type = 'D' ORDER BY backup_finish_date DESC"
    );
    const bkLog = await scopedQuery(
      "SELECT TOP 1 backup_finish_date FROM msdb.dbo.backupset WHERE database_name = DB_NAME() AND type = 'L' ORDER BY backup_finish_date DESC"
    );
    backupAccessible = true;
    lastFullBackupAt = bk[0]?.backup_finish_date || null;
    lastLogBackupAt = bkLog[0]?.backup_finish_date || null;
    lastBackupSizeMb = bk[0]?.size_mb !== undefined && bk[0]?.size_mb !== null ? Number(bk[0].size_mb) : null;
  } catch {
    backupAccessible = false;
  }

  const dbName = runtime?.database || 'inattend';
  return {
    provider: 'mssql',
    databaseName: dbName,
    server: runtime?.server || null,
    port: runtime?.port || 1433,
    encrypt: runtime?.encrypt ?? true,
    trustServerCertificate: runtime?.trustServerCertificate ?? false,
    trustedTenantRouting: Boolean(db?.trustedTenantRouting),
    rlsPolicies,
    recoveryModel,
    identities: {
      singleLogin: Boolean(db?.singleIdentityRouting),
      bootstrapLogin: boot?.user || null,
      runtimeLogin: runtime?.user || null,
      companyLogins,
    },
    lifecycle,
    mssqlBackup: {
      accessible: backupAccessible,
      lastFullBackupAt,
      lastLogBackupAt,
      lastBackupSizeMb,
      backupCommand: `.\\scripts\\mssql\\backup-database.ps1 -Database "${dbName}"`,
      verifyCommand: dbName.toLowerCase()==='inattend' ? '.\\scripts\\mssql\\test-recovery.ps1' : null,
    },
  };
}
