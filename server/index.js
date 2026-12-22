import express from 'express';
import {startLan} from './lan-https.js';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { brotliCompressSync, constants as zlibConstants, gzipSync } from 'node:zlib';
import { openDatabase } from './database.js';
import { startupSchemaMode } from './db-schema-mode.js';
import { createApp } from './app.js';
import { normalizePreviewFuturePunches, seedRealisticWorkspace } from './seed-realistic.js';
import { startBackgroundAlertScheduler } from './analytics-alerts.js';
import { startBackgroundMaintenanceScheduler } from './scheduler.js';
import { startDigestScheduler } from './modules/digest/configRoutes.js';
import { assertProductionVaultKey } from './crypto-vault.js';
import { startIntegrationScheduler } from './modules/integrations/sftpSyncEngine.js';
import {bootstrapCount,discover} from './bootstrap-discovery.js';
import {assertProductionTenantRouting} from './db-trusted-tenant.js';
import {assertMssqlStandaloneConfig,mssqlStandaloneMode} from './deployment-mode.js';
import {assertMssqlRuntimeIdentity} from './db-runtime-security.js';
import {assertCompanyDatabaseStartupClosed} from './mssql-company-startup.js';
import {assertSingleOrgStartupClosed} from './mssql-single-org-startup.js';
import {openSingleOrgRuntime} from './mssql-single-org-runtime.js';
import {readMssqlStartupState} from './mssql-startup-state.js';
import {configureOrganizationFlags} from './mssql-organization-flags.js';
import {singleIdentityCompanyIds} from './mssql-single-identity-config.js';
import {resolveSingleIdentityConnection} from './mssql-single-identity-secret.js';

function readCliArg(flag) {
  const idx = process.argv.indexOf(flag);
  if (idx !== -1 && idx + 1 < process.argv.length) return process.argv[idx + 1];
  const prefix = `${flag}=`;
  const hit = process.argv.find((a) => a.startsWith(prefix));
  return hit ? hit.slice(prefix.length) : '';
}

const COMPRESSIBLE_RE = /^(?:text\/|application\/(?:json|javascript|xml|xhtml\+xml|manifest\+json)|image\/svg\+xml)/i;

function responseCompression(req, res, next) {
  if (req.method === 'HEAD') return next();
  const accept = String(req.headers['accept-encoding'] || '');
  const encoding = /\bbr\b/i.test(accept) ? 'br' : /\bgzip\b/i.test(accept) ? 'gzip' : '';
  if (!encoding) return next();

  const origEnd = res.end.bind(res);
  const origWrite = res.write.bind(res);
  const chunks = [];
  let totalLen = 0;
  let passthrough = false;

  const shouldBypass = () => {
    if (res.headersSent) return true;
    if (res.getHeader('Content-Encoding')) return true;
    const ct = String(res.getHeader('Content-Type') || '');
    if (ct && !COMPRESSIBLE_RE.test(ct)) return true;
    return false;
  };

  res.write = (chunk, enc, cb) => {
    if (passthrough || shouldBypass()) {
      passthrough = true;
      return origWrite(chunk, enc, cb);
    }
    if (chunk) {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, typeof enc === 'string' ? enc : 'utf8');
      chunks.push(buf);
      totalLen += buf.length;
    }
    if (typeof enc === 'function') enc();
    else if (typeof cb === 'function') cb();
    return true;
  };

  res.end = (chunk, enc, cb) => {
    if (passthrough) return origEnd(chunk, enc, cb);
    if (chunk) {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, typeof enc === 'string' ? enc : 'utf8');
      chunks.push(buf);
      totalLen += buf.length;
    }
    const ct = String(res.getHeader('Content-Type') || '');
    if (res.headersSent || res.getHeader('Content-Encoding') || !ct || !COMPRESSIBLE_RE.test(ct) || totalLen < 1024) {
      const full = chunks.length === 1 ? chunks[0] : Buffer.concat(chunks);
      return origEnd(full, typeof enc === 'function' ? enc : cb);
    }
    try {
      const full = chunks.length === 1 ? chunks[0] : Buffer.concat(chunks);
      const compressed = encoding === 'br'
        ? brotliCompressSync(full, { params: { [zlibConstants.BROTLI_PARAM_QUALITY]: 4 } })
        : gzipSync(full, { level: 6 });
      res.setHeader('Content-Encoding', encoding);
      res.setHeader('Vary', 'Accept-Encoding');
      res.setHeader('Content-Length', String(compressed.length));
      res.removeHeader('ETag');
      return origEnd(compressed, typeof enc === 'function' ? enc : cb);
    } catch {
      const full = chunks.length === 1 ? chunks[0] : Buffer.concat(chunks);
      return origEnd(full, typeof enc === 'function' ? enc : cb);
    }
  };
  next();
}

assertCompanyDatabaseStartupClosed();
assertSingleOrgStartupClosed();
assertProductionVaultKey();
const mssqlStandalone = mssqlStandaloneMode();
const singleOrg = process.env.INATTEND_MSSQL_SINGLE_ORG === '1';
if (!singleOrg) {
  assertMssqlStandaloneConfig({ provider: process.env.DB_PROVIDER || 'sqlite', standalone: mssqlStandalone, trustedTenantRouting: process.env.INATTEND_TRUSTED_TENANT_ROUTING === '1', companyConnections: process.env.INATTEND_COMPANY_DB_URLS });
  assertProductionTenantRouting({ production: process.env.NODE_ENV === 'production', provider: process.env.DB_PROVIDER || 'sqlite', trustedTenantRouting: process.env.INATTEND_TRUSTED_TENANT_ROUTING === '1', standalone: mssqlStandalone });
}
let db = singleOrg ? await openSingleOrgRuntime() : await openDatabase({
  provider: process.env.DB_PROVIDER || 'sqlite',
  url: await resolveSingleIdentityConnection(),
  sqlitePath: process.env.SQLITE_PATH || '.data/inattend.db',
  companyConnections: process.env.INATTEND_COMPANY_DB_URLS,
  bootstrapUrl: process.env.INATTEND_BOOTSTRAP_DATABASE_URL,
  trustedTenantRouting: process.env.INATTEND_TRUSTED_TENANT_ROUTING==='1',
  singleIdentityCompanyIds: singleIdentityCompanyIds(),
  // Network database runtime identities verify schema only; migrations use a separate command.
  schemaMode: startupSchemaMode({provider:process.env.DB_PROVIDER||'sqlite',production:process.env.NODE_ENV==='production',requested:process.env.INATTEND_SCHEMA_MODE}),
});
if(db.provider==='mssql'){
  try{await assertMssqlRuntimeIdentity(db.query)}catch(error){await db.close();throw error}
  try{db=await configureOrganizationFlags(db,process.env.INATTEND_MSSQL_FLAG_STORAGE)}catch(error){await db.close();throw error}
}

const setupKey = process.env.INATTEND_SETUP_KEY || '';
const production = process.env.NODE_ENV === 'production';
let userCount;
if (db.provider === 'mssql') {
  const setupState = await readMssqlStartupState(db,{production,setupKey});
  userCount = setupState.userCount;
} else {
  userCount = await bootstrapCount(db,'userCount');
  if (production) {
    const admins = await bootstrapCount(db,'activeSystemAdmins');
    if (!admins && (userCount > 0 || setupKey.length < 32)) {
      await db.close();
      throw new Error('Production requires an active company-wide System Administrator, or an empty database and INATTEND_SETUP_KEY of at least 32 characters for initial setup.');
    }
  }
}
if (!production && process.env.INATTEND_PREVIEW === '1' && userCount === 0 && db.provider === 'sqlite' && !setupKey) {
  await seedRealisticWorkspace(db);
}

const hasSeededExecutive = !production && (await discover(db,'login',['rajesh.kulkarni'])).length > 0;
const previewData = !production && (process.env.INATTEND_PREVIEW === '1' || hasSeededExecutive);
if (previewData) {
  await normalizePreviewFuturePunches(db);
}

const devOrigins = !production
  ? ['3000', '4173', '5173', '5174', '5175', '8080'].flatMap((p) => [
      `http://localhost:${p}`,
      `http://127.0.0.1:${p}`,
      `http://[::1]:${p}`,
    ])
  : undefined;
const app = createApp(db, { setupKey, previewData, mssqlStandalone, ...(devOrigins ? { allowedOrigins: devOrigins } : {}) });
const stopAlertScheduler = startBackgroundAlertScheduler(db);
const stopMaintenanceScheduler = startBackgroundMaintenanceScheduler(db);
const stopIntegrationScheduler = startIntegrationScheduler(db);
const stopDigestScheduler = startDigestScheduler(db);
const rootApp = express();
rootApp.disable('x-powered-by');
rootApp.use(responseCompression);
rootApp.use(app);

// Always serve sw.js uncached so browsers pick up Service Worker updates immediately.
rootApp.use((req, res, next) => {
  if (req.path === '/sw.js') {
    res.set('Cache-Control', 'no-cache, no-store, must-revalidate');
  }
  next();
});

let vite = null;
const distDir = resolve('dist');
if (process.env.NODE_ENV === 'production' && existsSync(resolve(distDir, 'index.html'))) {
  rootApp.use(
    '/assets',
    express.static(resolve(distDir, 'assets'), {
      maxAge: '1y',
      immutable: true,
    })
  );
  rootApp.use(
    express.static(distDir, {
      setHeaders: (res, filePath) => {
        if (filePath.endsWith('index.html') || filePath.endsWith('sw.js')) {
          res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
        }
      },
    })
  );
  rootApp.get('*', (_req, res) => {
    res.set('Cache-Control', 'no-cache, no-store, must-revalidate');
    res.sendFile(resolve(distDir, 'index.html'));
  });
} else {
  const { createServer: createViteServer } = await import('vite');
  vite = await createViteServer({
    server: { middlewareMode: true, hmr: false, ws: false },
    appType: 'spa',
  });
  rootApp.use(vite.middlewares);
}

const cliPort = Number(readCliArg('--port'));
const port = (Number.isFinite(cliPort) && cliPort > 0 ? cliPort : Number(process.env.PORT)) || 3000;
const host = readCliArg('--host') || process.env.HOST || '0.0.0.0';
const lanFolder = process.env.INATTEND_SERVICE_HOST==='1' && port===3000 && process.env.INATTEND_TLS_DIRECTORY;
if(lanFolder && (!production || host!=='127.0.0.1'))throw Error('LAN TLS requires production and loopback HTTP');
const lanServer=lanFolder ? startLan(rootApp,lanFolder) : null;
const server = rootApp.listen(port, host, () => {
  console.log(`InAttend server listening at http://${host}:${port}`);
  if (db.provider === 'mssql') console.log(`InAttend database: SQL Server (${mssqlStandalone ? 'standalone mode' : db.trustedTenantRouting ? 'trusted tenant routing' : 'default mode'}, schema v${db.schemaVersion}).`);
});

let shuttingDown = false;
if (process.env.INATTEND_SERVICE_HOST === '1') {
  const stop = () => process.emit('SIGTERM');
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', input => { if (input.trim() === 'shutdown') stop(); });
  process.stdin.once('end', stop);
}
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    if (shuttingDown) return;
    shuttingDown = true;
    lanServer?.close();
    lanServer?.closeAllConnections();
    const forceExit = setTimeout(() => process.exit(0), 2500);
    forceExit.unref();
    server.close(async () => {
      try {
        stopAlertScheduler();
        stopMaintenanceScheduler();
        stopIntegrationScheduler();
        stopDigestScheduler();
        if (vite) await vite.close();
        await db.close();
      } finally {
        process.exit(0);
      }
    });
    server.closeIdleConnections?.();
    server.closeAllConnections?.();
  });
}
