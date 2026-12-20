import {requestScopedDb} from '../../db-scoped-view.js';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { CONNECTION_AUTH_METHODS, CONNECTION_DIRECTIONS, CONNECTION_TRANSPORTS, EXTERNAL_SOURCES } from '../../../shared/integrations/constants.js';
import { encryptSecret } from '../../crypto-vault.js';
import { checkIdempotencyRun, saveIdempotencyRun, sha256Hex } from '../imports/importHelpers.js';
import { requireModule } from '../flags/requireModule.js';
import { validatePrivateKeyRef, validatePublicKeyArmored } from './pgpAdapter.js';
import { createSftpTransport } from './sftpTransport.js';
import { checkMissingFileDeadMansSwitch, runConnectionInboundSync } from './sftpSyncEngine.js';
import { assertSafeSftpHost, sanitizeRemotePath } from './ssrfGuard.js';

const fail = (message, status, code) => Object.assign(new Error(message), { status, code });

const connSchema = z.object({
  scope: z.enum(['tenant', 'company']).optional().default('tenant'),
  name: z.string().trim().min(2).max(120),
  externalSource: z.enum(EXTERNAL_SOURCES),
  direction: z.enum(CONNECTION_DIRECTIONS).default('INBOUND'),
  transport: z.enum(CONNECTION_TRANSPORTS).default('SFTP'),
  host: z.string().trim().max(255).optional().nullable(),
  port: z.coerce.number().int().min(1).max(65535).default(22),
  username: z.string().trim().max(128).optional().nullable(),
  authMethod: z.enum(CONNECTION_AUTH_METHODS).default('SSH_KEY'),
  secret: z.string().max(16000).optional().nullable(),
  knownHostFingerprint: z.string().trim().max(160).optional().nullable(),
  inboundPath: z.string().trim().max(255).optional().nullable(),
  outboundPath: z.string().trim().max(255).optional().nullable(),
  archivePath: z.string().trim().max(255).optional().nullable(),
  requireReadyMarker: z.boolean().default(true),
  pgpEnabled: z.boolean().default(false),
  pgpPublicKeyArmored: z.string().max(16000).optional().nullable(),
  pgpPrivateKeyRef: z.string().trim().max(160).optional().nullable(),
  mappingProfileId: z.string().trim().max(64).optional().nullable(),
  scheduleCron: z.string().trim().max(64).optional().nullable(),
  expectedIntervalMinutes: z.coerce.number().int().min(15).max(10080).default(1440),
  isEnabled: z.boolean().default(true),
  rowVersion: z.coerce.number().int().min(1).optional(),
});

// Strip all encrypted / private secret fields from API JSON
export function sanitizeConnectionRow(r) {
  return {
    id: r.id,
    tenantId: r.tenant_id,
    companyId: r.company_id || null,
    name: r.name,
    externalSource: r.external_source,
    direction: r.direction,
    transport: r.transport,
    host: r.host || '',
    port: Number(r.port || 22),
    username: r.username || '',
    authMethod: r.auth_method || 'SSH_KEY',
    hasSecret: Boolean(r.secret_ciphertext),
    knownHostFingerprint: r.known_host_fingerprint || '',
    inboundPath: r.inbound_path || '',
    outboundPath: r.outbound_path || '',
    archivePath: r.archive_path || '',
    requireReadyMarker: Boolean(Number(r.require_ready_marker)),
    pgpEnabled: Boolean(Number(r.pgp_enabled)),
    hasPgpPublicKey: Boolean(r.pgp_public_key_armored),
    pgpPrivateKeyRef: r.pgp_private_key_ref || '',
    mappingProfileId: r.mapping_profile_id || '',
    scheduleCron: r.schedule_cron || '',
    expectedIntervalMinutes: Number(r.expected_interval_minutes || 1440),
    isEnabled: Boolean(Number(r.is_enabled)),
    lastCheckedAt: r.last_checked_at || null,
    lastSuccessAt: r.last_success_at || null,
    lastMissingAlertAt: r.last_missing_alert_at || null,
    rowVersion: Number(r.row_version || 1),
    updatedAt: r.updated_at,
  };
}

export function registerConnectionsRoutes(app, { db, auth, can, wrap, audit }) {
  const canInt = can('company.configure', 'system.read');
  const gateHris = requireModule(db, 'INT_HRIS_SYNC');
  const getMockStore = connId => app.locals?.mockSftpStores?.get?.(connId) || null;

  // Static subpaths MUST come BEFORE /:id parameterized routes
  app.post('/api/integrations/connections/test', auth, gateHris, canInt, wrap(async (req, res) => {
    const d = z.object({
      connectionId: z.string().uuid().optional(),
      host: z.string().trim().min(1).max(255),
      port: z.coerce.number().int().min(1).max(65535).default(22),
      username: z.string().trim().min(1).max(128),
      authMethod: z.enum(CONNECTION_AUTH_METHODS).default('SSH_KEY'),
      secret: z.string().max(16000).optional(),
      knownHostFingerprint: z.string().trim().max(160).optional().nullable(),
    }).parse(req.body);

    await assertSafeSftpHost(d.host);
    let cipher = d.secret ? encryptSecret(d.secret) : '';
    if (!cipher && d.connectionId) {
      const existing = await requestScopedDb(db,req.user).query('SELECT secret_ciphertext,host,port,username,auth_method,known_host_fingerprint FROM integration_connections WHERE id=? AND tenant_id=? AND (company_id IS NULL OR company_id=?)', [d.connectionId, req.user.tenant_id||req.user.home_company_id|| req.user.company_id,req.user.company_id]);
      if (!existing.length) throw fail('Connection not found.',404,'NOT_FOUND');
      const saved=existing[0];
      if(String(saved.host||'').toLowerCase()!==d.host.toLowerCase()||Number(saved.port||22)!==d.port||String(saved.username||'')!==d.username||saved.auth_method!==d.authMethod||String(saved.known_host_fingerprint||'')!==String(d.knownHostFingerprint||''))throw fail('Supply the secret again when changing connection details.',400,'CONNECTION_DETAILS_CHANGED');
      cipher = existing[0]?.secret_ciphertext || '';
    }
    const transport = createSftpTransport({
      id: d.connectionId, host: d.host, port: d.port, username: d.username, auth_method: d.authMethod,
      secret_ciphertext: cipher, known_host_fingerprint: d.knownHostFingerprint || null,
    }, { mockStore: getMockStore(d.connectionId) });

    const result = await transport.verifyConnection();
    res.json(result);
  }));

  app.post('/api/integrations/connections/check-missing', auth, gateHris, canInt, wrap(async (req, res) => {
    const alerts = await checkMissingFileDeadMansSwitch(db, { companyId: req.user.company_id,tenantId:req.user.tenant_id||req.user.home_company_id||req.user.company_id });
    res.json({ alerts, checkedAt: new Date().toISOString() });
  }));

  app.get('/api/integrations/runs', auth, gateHris, canInt, wrap(async (req, res) => {
    const c = req.user.company_id;
    const [inbound, outbound] = await Promise.all([
      requestScopedDb(db,req.user).query(
        `SELECT id, connection_id, transport, remote_filename, pgp_encrypted, file_size_bytes,
                dataset_type, import_mode, source_system, source_filename, source_checksum_sha256,
                status, total_rows, created_count, updated_count, skipped_count, dlq_count,
                error_summary, audit_note, missing_file_alert_sent_at, started_at, finished_at, created_at
         FROM integration_sync_runs WHERE company_id=? ORDER BY created_at DESC LIMIT 100`,
        [c]
      ),
      requestScopedDb(db,req.user).query(
        `SELECT id, connection_id, period_key, template_type, snapshot_version, previous_snapshot_version,
                is_retro_delta, row_count, unmapped_warning_count, checksum_sha256,
                delivered_transport, delivery_status, exported_by, exported_at
         FROM sealed_export_runs WHERE company_id=? ORDER BY exported_at DESC LIMIT 100`,
        [c]
      ),
    ]);
    res.json({ inbound, outbound });
  }));

  app.get('/api/integrations/connections', auth, gateHris, canInt, wrap(async (req, res) => {
    const tenantId = req.user.tenant_id||req.user.home_company_id|| req.user.company_id;
    const rows = await requestScopedDb(db,req.user).query(
      'SELECT * FROM integration_connections WHERE tenant_id=? AND (company_id IS NULL OR company_id=?) ORDER BY name ASC',
      [tenantId, req.user.company_id]
    );
    res.json({ connections: rows.map(sanitizeConnectionRow) });
  }));

  app.post('/api/integrations/connections', auth, gateHris, canInt, wrap(async (req, res) => {
    const d = connSchema.parse(req.body);
    if (d.transport === 'SFTP') await assertSafeSftpHost(d.host);
    const pgpPub = await validatePublicKeyArmored(d.pgpPublicKeyArmored);
    const pgpRef = validatePrivateKeyRef(d.pgpPrivateKeyRef);
    const id = randomUUID(), now = new Date().toISOString();
    const tenantId = req.user.tenant_id||req.user.home_company_id|| req.user.company_id;
    const companyCol = d.scope === 'company' ? req.user.company_id : null;
    const secretCipher = d.secret ? encryptSecret(d.secret) : null;

    await db.scopedTransaction(req.user, async q => {
      await q(
        `INSERT INTO integration_connections(
          id, tenant_id, company_id, name, external_source, direction, transport, host, port, username, auth_method,
          secret_ciphertext, known_host_fingerprint, inbound_path, outbound_path, archive_path, require_ready_marker,
          pgp_enabled, pgp_public_key_armored, pgp_private_key_ref, mapping_profile_id, schedule_cron,
          expected_interval_minutes, is_enabled, row_version, created_at, updated_by, updated_at
        ) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,1,?,?,?)`,
        [
          id, tenantId, companyCol, d.name, d.externalSource, d.direction, d.transport, d.host || null, d.port,
          d.username || null, d.authMethod, secretCipher, d.knownHostFingerprint || null,
          d.inboundPath ? sanitizeRemotePath(d.inboundPath) : null, d.outboundPath ? sanitizeRemotePath(d.outboundPath) : null,
          d.archivePath ? sanitizeRemotePath(d.archivePath) : null, d.requireReadyMarker ? 1 : 0,
          d.pgpEnabled ? 1 : 0, pgpPub || null, pgpRef || null, d.mappingProfileId || null,
          d.scheduleCron || null, d.expectedIntervalMinutes, d.isEnabled ? 1 : 0, now, req.user.id, now,
        ]
      );
      await audit(q, req.user, 'integration.connection_created', `${id}:${d.name}`);
    });
    const saved = await requestScopedDb(db,req.user).query('SELECT * FROM integration_connections WHERE id=? AND tenant_id=? AND (company_id IS NULL OR company_id=?)', [id,tenantId,req.user.company_id]);
    if (!saved.length) throw fail('Connection not found.',404,'NOT_FOUND');
    res.status(201).json(sanitizeConnectionRow(saved[0]));
  }));

  app.put('/api/integrations/connections/:id', auth, gateHris, canInt, wrap(async (req, res) => {
    const id = z.string().uuid().parse(req.params.id);
    const d = connSchema.parse(req.body);
    if (d.transport === 'SFTP') await assertSafeSftpHost(d.host);
    const pgpPub = await validatePublicKeyArmored(d.pgpPublicKeyArmored);
    const pgpRef = validatePrivateKeyRef(d.pgpPrivateKeyRef);
    const tenantId = req.user.tenant_id||req.user.home_company_id|| req.user.company_id;
    const now = new Date().toISOString();

    await db.scopedTransaction(req.user, async q => {
      const cur = await q('SELECT * FROM integration_connections WHERE id=? AND tenant_id=? AND (company_id IS NULL OR company_id=?)', [id, tenantId,req.user.company_id]);
      if (!cur.length) throw fail('Connection not found.', 404, 'NOT_FOUND');
      if (d.rowVersion !== undefined && Number(cur[0].row_version || 1) !== d.rowVersion) {
        throw fail('Connection was modified elsewhere. Refresh and retry.', 409, 'VERSION_CONFLICT');
      }
      const saved=cur[0];
      if(!d.secret&&saved.secret_ciphertext&&(String(saved.host||'').toLowerCase()!==String(d.host||'').toLowerCase()||Number(saved.port||22)!==d.port||String(saved.username||'')!==String(d.username||'')||saved.auth_method!==d.authMethod||String(saved.known_host_fingerprint||'')!==String(d.knownHostFingerprint||'')))throw fail('Supply the secret again when changing connection details.',400,'CONNECTION_DETAILS_CHANGED');
      const nextCipher = d.secret ? encryptSecret(d.secret) : cur[0].secret_ciphertext;
      await q(
        `UPDATE integration_connections
         SET name=?, external_source=?, direction=?, transport=?, host=?, port=?, username=?, auth_method=?,
             secret_ciphertext=?, known_host_fingerprint=?, inbound_path=?, outbound_path=?, archive_path=?,
             require_ready_marker=?, pgp_enabled=?, pgp_public_key_armored=?, pgp_private_key_ref=?,
             mapping_profile_id=?, schedule_cron=?, expected_interval_minutes=?, is_enabled=?,
             row_version=row_version+1, updated_by=?, updated_at=?
         WHERE id=? AND tenant_id=? AND (company_id IS NULL OR company_id=?)`,
        [
          d.name, d.externalSource, d.direction, d.transport, d.host || null, d.port, d.username || null, d.authMethod,
          nextCipher, d.knownHostFingerprint || null, d.inboundPath ? sanitizeRemotePath(d.inboundPath) : null,
          d.outboundPath ? sanitizeRemotePath(d.outboundPath) : null, d.archivePath ? sanitizeRemotePath(d.archivePath) : null,
          d.requireReadyMarker ? 1 : 0, d.pgpEnabled ? 1 : 0, pgpPub || cur[0].pgp_public_key_armored || null,
          pgpRef || null, d.mappingProfileId || null, d.scheduleCron || null, d.expectedIntervalMinutes,
          d.isEnabled ? 1 : 0, req.user.id, now, id, tenantId, req.user.company_id,
        ]
      );
      await audit(q, req.user, 'integration.connection_updated', `${id}:${d.name}`);
    });
    const updated = await requestScopedDb(db,req.user).query('SELECT * FROM integration_connections WHERE id=? AND tenant_id=? AND (company_id IS NULL OR company_id=?)', [id,tenantId,req.user.company_id]);
    if (!updated.length) throw fail('Connection not found.',404,'NOT_FOUND');
    res.json(sanitizeConnectionRow(updated[0]));
  }));

  app.delete('/api/integrations/connections/:id', auth, gateHris, canInt, wrap(async (req, res) => {
    const id = z.string().uuid().parse(req.params.id);
    const tenantId = req.user.tenant_id||req.user.home_company_id|| req.user.company_id;
    await db.scopedTransaction(req.user, async q => {
      const cur = await q('SELECT id FROM integration_connections WHERE id=? AND tenant_id=? AND (company_id IS NULL OR company_id=?)', [id, tenantId,req.user.company_id]);
      if (!cur.length) throw fail('Connection not found.', 404, 'NOT_FOUND');
      if (db.provider === 'mssql') await q('EXEC dbo.inattend_delete_integration_connection ?, ?, ?', [id, tenantId, req.user.company_id]);
      else await q('DELETE FROM integration_connections WHERE id=? AND tenant_id=? AND (company_id IS NULL OR company_id=?)', [id, tenantId,req.user.company_id]);
      await audit(q, req.user, 'integration.connection_deleted', id);
    });
    res.status(204).end();
  }));

  app.post('/api/integrations/connections/:id/run-sync', auth, gateHris, canInt, wrap(async (req, res) => {
    const id = z.string().uuid().parse(req.params.id);
    const d = z.object({ auditNote: z.string().trim().max(400).optional().default('Manual SFTP sync trigger') }).optional().default({}).parse(req.body);
    const tenantId = req.user.tenant_id||req.user.home_company_id|| req.user.company_id;
    const c = req.user.company_id;
    const idemKey = String(req.get('Idempotency-Key') || '').trim().slice(0, 128) || null;
    const payloadHash = sha256Hex(JSON.stringify({ id, auditNote: d.auditNote }));

    if (idemKey) {
      const replay = await checkIdempotencyRun(requestScopedDb(db,req.user).query, c, `/api/integrations/connections/${id}/run-sync`, idemKey, payloadHash);
      if (replay) return res.status(replay.status).json(replay.body);
    }

    const rows = await requestScopedDb(db,req.user).query('SELECT * FROM integration_connections WHERE id=? AND tenant_id=? AND (company_id IS NULL OR company_id=?)', [id, tenantId,c]);
    if (!rows.length) throw fail('Connection not found.', 404, 'NOT_FOUND');

    const result = await runConnectionInboundSync(requestScopedDb(db,req.user), req.user, rows[0], {
      mockStore: getMockStore(id), auditNote: d.auditNote, auditFn: audit,
    });
    if (idemKey) {
      await saveIdempotencyRun(requestScopedDb(db,req.user).query, randomUUID(), c, `/api/integrations/connections/${id}/run-sync`, idemKey, payloadHash, 200, result).catch(() => {});
    }
    res.json(result);
  }));
}
