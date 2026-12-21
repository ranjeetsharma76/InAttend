// Read-only SQL Server 2022 preflight checker (zero DDL, zero writes, zero secrets logged).
import net from 'node:net';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

const require = createRequire(import.meta.url);
const mssql = require('mssql');

function parseTarget(rawUrl) {
  const url = String(rawUrl || '').trim();
  if (!url) throw new Error('Connection string is empty.');
  if (/^mssql:\/\//i.test(url)) {
    const parsed = new URL(url);
    const params = new URLSearchParams(parsed.search);
    const enc = (params.get('encrypt') ?? 'true').toLowerCase() !== 'false';
    const trust = (params.get('trustServerCertificate') ?? 'false').toLowerCase() === 'true';
    return {
      host: parsed.hostname,
      port: Number(parsed.port || 1433),
      database: parsed.pathname.replace(/^\//, ''),
      encrypt: enc,
      trustServerCertificate: trust,
    };
  }
  const kv = new Map();
  for (const part of url.split(';')) {
    const eq = part.indexOf('=');
    if (eq === -1) continue;
    kv.set(part.slice(0, eq).trim().toLowerCase(), part.slice(eq + 1).trim());
  }
  const serverRaw = kv.get('server') || kv.get('data source') || '';
  // "host\\INSTANCE" (e.g. localhost\\SQLEXPRESS) or "host,port" or "host\\INSTANCE,port".
  const [hostPart, portPart] = serverRaw.replace(/^tcp:/i, '').split(',');
  const [host, instanceName = ''] = hostPart.split('\\');
  const portStr = portPart;
  const encRaw = (kv.get('encrypt') ?? 'true').toLowerCase();
  const trustRaw = (kv.get('trustservercertificate') ?? 'false').toLowerCase();
  return {
    host: (host || '').trim(),
    instanceName: instanceName.trim(),
    explicitPort: Boolean(portStr && portStr.trim()),
    port: Number(portStr || 1433),
    database: kv.get('database') || kv.get('initial catalog') || '',
    encrypt: !['false', 'no', '0'].includes(encRaw),
    trustServerCertificate: ['true', 'yes', '1'].includes(trustRaw),
  };
}

function checkNodeVersion() {
  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  const minRaw = String(pkg.engines?.node || '>=22.13.0').replace(/[^0-9.]/g, '');
  const toTuple = v => v.split('.').map(n => Number(n) || 0);
  const cur = toTuple(process.versions.node);
  const req = toTuple(minRaw);
  const ok = cur[0] > req[0] || (cur[0] === req[0] && (cur[1] > req[1] || (cur[1] === req[1] && cur[2] >= req[2])));
  return { ok, current: process.versions.node, required: `>=${minRaw}` };
}

function checkTcp(host, port, timeoutMs = 5000) {
  return new Promise(resolve => {
    const start = Date.now();
    const socket = net.createConnection({ host, port });
    let done = false;
    const finish = (ok, detail) => {
      if (done) return;
      done = true;
      socket.destroy();
      resolve({ ok, detail, latencyMs: Date.now() - start });
    };
    socket.setTimeout(timeoutMs);
    socket.once('connect', () => finish(true, `TCP reachable (${host}:${port})`));
    socket.once('timeout', () => finish(false, `TCP timeout after ${timeoutMs}ms (${host}:${port})`));
    socket.once('error', err => finish(false, `TCP error (${host}:${port}): ${err.code || err.message}`));
  });
}

export async function runMssqlPreflight(rawUrl) {
  const checks = [];
  const warnings = [];
  const failures = [];
  const record = (name, ok, detail, warnOnly = false) => {
    checks.push({ name, ok, warnOnly, detail });
    if (!ok) (warnOnly ? warnings : failures).push(`${name}: ${detail}`);
  };

  const node = checkNodeVersion();
  record('node_version', node.ok, `v${node.current} (requires ${node.required})`);

  let target;
  try {
    target = parseTarget(rawUrl);
    if (!target.host || !Number.isInteger(target.port) || target.port <= 0) {
      throw new Error('Could not parse SQL Server host/port from connection string.');
    }
    record('connection_parse', true, `host=${target.host} port=${target.port} database=${target.database || '(default)'}`);
  } catch (err) {
    record('connection_parse', false, err.message);
    return { ok: false, checks, warnings, failures };
  }

  const tlsStrict = target.encrypt && !target.trustServerCertificate;
  const tlsDetail = `Encrypt=${target.encrypt};TrustServerCertificate=${target.trustServerCertificate}`;
  record('tls_mode', tlsStrict, tlsStrict ? tlsDetail : `${tlsDetail} (use CA-trusted cert for production)`, true);

  if (target.instanceName && !target.explicitPort) {
    // Named instances usually listen on a dynamic port resolved by the SQL Server Browser
    // service (UDP 1434). Skip the fixed-port probe and let the driver connect below.
    record('tcp_reachability', true, `named instance ${target.host}\\${target.instanceName}: port resolved through SQL Server Browser (UDP 1434); if the connection fails, start SQL Server Browser or set a fixed port as Server=${target.host},<port>`, true);
  } else {
    const tcp = await checkTcp(target.host, target.port);
    record('tcp_reachability', tcp.ok, `${tcp.detail} [${tcp.latencyMs}ms]${tcp.ok ? '' : ' - check that TCP/IP is enabled in SQL Server Configuration Manager and the port is open'}`);
    if (!tcp.ok) return { ok: false, checks, warnings, failures };
  }

  let pool;
  try {
    pool = await new mssql.ConnectionPool(rawUrl).connect();
    const meta = (await pool.request().query(`SELECT
      CONVERT(INT, SERVERPROPERTY('ProductMajorVersion')) AS major_version,
      CONVERT(NVARCHAR(128), SERVERPROPERTY('ProductVersion')) AS product_version,
      CONVERT(NVARCHAR(64), SERVERPROPERTY('Edition')) AS edition,
      CASE WHEN (@@OPTIONS & 256) = 256 THEN 1 ELSE 0 END AS quoted_identifier,
      CASE WHEN (@@OPTIONS & 32) = 32 THEN 1 ELSE 0 END AS ansi_nulls,
      (SELECT COUNT(*) FROM sys.tables WHERE is_ms_shipped = 0) AS table_count,
      CASE WHEN OBJECT_ID(N'dbo.schema_migrations', N'U') IS NOT NULL THEN 1 ELSE 0 END AS has_migrations`)).recordset[0];

    const major = Number(meta.major_version || 0);
    // SQL Server 2022 (16.x) is the verified target. 2017/2019 (14.x/15.x) support every
    // construct the migrations use (CREATE OR ALTER, OPENJSON, signed modules, filtered
    // indexes) but have not been exercised end to end, so they pass with a warning.
    if (major >= 16) record('sql_version', true, `${meta.product_version} (${meta.edition}; major=${major})`);
    else if (major >= 14) record('sql_version', false, `${meta.product_version} (${meta.edition}; major=${major}). SQL Server 2017/2019 should work but only SQL Server 2022 has been verified end to end.`, true);
    else record('sql_version', false, `${meta.product_version} (${meta.edition}; major=${major}); SQL Server 2017 (14.x) or newer is required, 2022 recommended.`);
    const compat = Number((await pool.request().query('SELECT compatibility_level AS c FROM sys.databases WHERE database_id = DB_ID()')).recordset[0]?.c || 0);
    record('compatibility_level', compat >= 130, `database compatibility level ${compat} (OPENJSON needs 130 or higher)`);
    record('quoted_identifier', Number(meta.quoted_identifier) === 1, `QUOTED_IDENTIFIER=${meta.quoted_identifier}`);
    record('ansi_nulls', Number(meta.ansi_nulls) === 1, `ANSI_NULLS=${meta.ansi_nulls}`);

    let schemaVersion = 0;
    let dbState = 'empty';
    if (Number(meta.has_migrations) === 1) {
      const mv = (await pool.request().query('SELECT COALESCE(MAX(version), 0) AS v FROM dbo.schema_migrations')).recordset[0];
      schemaVersion = Number(mv?.v || 0);
      dbState = schemaVersion > 0 ? `migrated (v${schemaVersion})` : 'existing (empty schema_migrations)';
    } else if (Number(meta.table_count) > 0) {
      dbState = `existing (${meta.table_count} user tables, no schema_migrations)`;
      warnings.push(`database_state: ${dbState}`);
    }
    record('database_state', true, `${dbState}; user_tables=${meta.table_count}`);
  } catch (err) {
    record('sql_connect', false, `${err.code || 'ERROR'}: ${err.message}`);
  } finally {
    if (pool) await pool.close().catch(() => {});
  }

  return { ok: failures.length === 0, checks, warnings, failures };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const envName = process.argv[2] || 'DATABASE_URL';
  const rawUrl = process.env[envName] || process.env.INATTEND_MIGRATION_DATABASE_URL || '';
  if (!rawUrl) {
    console.error(`Set ${envName} (or INATTEND_MIGRATION_DATABASE_URL) before running mssql-preflight.mjs.`);
    process.exitCode = 1;
  } else {
    const result = await runMssqlPreflight(rawUrl);
    console.log(JSON.stringify(result, null, 2));
    if (!result.ok) process.exitCode = 2;
  }
}
