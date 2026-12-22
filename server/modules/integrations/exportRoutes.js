import {requestScopedDb} from '../../db-scoped-view.js';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { EXPORT_TEMPLATE_META, EXPORT_TEMPLATE_TYPES } from '../../../shared/integrations/constants.js';
import { requireModule } from '../flags/requireModule.js';
import { checkIdempotencyRun, saveIdempotencyRun, sha256Hex } from '../imports/importHelpers.js';
import { generateSealedExportPackage } from './exportTemplates.js';
import { encryptOutboundPgp } from './pgpAdapter.js';
import { createSftpTransport } from './sftpTransport.js';
import {requireEnabledConnection} from './archiveBoundary.js';
import {getCompanyConnection} from './companyIntegrationConnectionsService.js';
import {recordCompanySealedExport} from './companyDlqAndExportOpsService.js';

const fail = (message, status, code) => Object.assign(new Error(message), { status, code });

const exportReqSchema = z.object({
  periodKey: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/),
  templateType: z.enum(EXPORT_TEMPLATE_TYPES),
  retroDelta: z.boolean().optional().default(false),
  connectionId: z.string().uuid().optional().nullable(),
  blockOnUnmapped: z.boolean().optional().default(false),
});

export function registerExportRoutes(app, { db, auth, can, wrap, audit }) {
  const canExport = can('payroll.read', 'payroll.prepare', 'payroll.close', 'company.configure');
  const gateClose = requireModule(db, 'MOD_PERIOD_CLOSE');
  const gateConnector = requireModule(db, 'INT_PAYROLL_CONNECTOR');
  const getMockStore = connId => app.locals?.mockSftpStores?.get?.(connId) || null;

  // Static subpaths registered BEFORE any parameterized routes
  app.get('/api/integrations/exports/templates', auth, gateClose, gateConnector, canExport, wrap(async (_req, res) => {
    res.json({ templates: Object.values(EXPORT_TEMPLATE_META) });
  }));

  app.post('/api/integrations/exports/preview', auth, gateClose, gateConnector, canExport, wrap(async (req, res) => {
    const d = exportReqSchema.parse(req.body);
    let pkg;
    await db.scopedTransaction(req.user, async q => {
      pkg = await generateSealedExportPackage(q, req.user, d,db);
    });
    res.json({
      periodKey: pkg.periodKey,
      templateType: pkg.templateType,
      snapshotVersion: pkg.snapshotVersion,
      previousSnapshotVersion: pkg.previousSnapshotVersion,
      isRetroDelta: pkg.isRetroDelta,
      headers: pkg.headers,
      previewRows: pkg.rows.slice(0, 100),
      rowCount: pkg.rowCount,
      unmappedWarnings: pkg.unmappedWarnings,
      unmappedWarningCount: pkg.unmappedWarningCount,
      adminNote: pkg.adminNote,
      checksumSha256: pkg.checksumSha256,
      filename: pkg.filename,
    });
  }));

  app.post('/api/integrations/exports/push', auth, gateClose, gateConnector, canExport, wrap(async (req, res) => {
    const d = exportReqSchema.parse(req.body);
    const companyId = req.user.company_id;
    const tenantId = req.user.tenant_id||req.user.home_company_id|| companyId;
    const idemKey = String(req.get('Idempotency-Key') || '').trim().slice(0, 128) || null;
    const payloadHash = sha256Hex(JSON.stringify(d));

    if (idemKey) {
      const replay = await checkIdempotencyRun(requestScopedDb(db,req.user).query, companyId, '/api/integrations/exports/push', idemKey, payloadHash);
      if (replay) return res.status(replay.status).json(replay.body);
    }

    let pkg;
    await db.scopedTransaction(req.user, async q => {
      pkg = await generateSealedExportPackage(q, req.user, d,db);
    });

    if (d.blockOnUnmapped && pkg.unmappedWarningCount > 0) {
      throw fail(`Blocked: ${pkg.unmappedWarningCount} unmapped code category warning(s) must be mapped before pushing.`, 409, 'UNMAPPED_CODES_PRESENT');
    }

    let deliveredTransport = 'MANUAL_DOWNLOAD';
    let deliveryStatus = 'READY';
    let finalFilename = pkg.filename;
    let payloadOut = pkg.csvText;

    if (d.connectionId) {
      const conn = db.provider==='mssql'
        ? await getCompanyConnection({db,user:req.user,id:d.connectionId})
        : (await requestScopedDb(db,req.user).query('SELECT * FROM integration_connections WHERE id=? AND tenant_id=? AND (company_id IS NULL OR company_id=?)', [d.connectionId, tenantId,companyId]))[0];
      if (!conn) throw fail('Target integration connection not found.', 404, 'NOT_FOUND');
      requireEnabledConnection(conn);
      if (Number(conn.pgp_enabled)) {
        payloadOut = await encryptOutboundPgp(pkg.csvText, conn.pgp_public_key_armored);
        finalFilename = `${pkg.filename}.pgp`;
      }
      if (conn.transport === 'SFTP') {
        const transport = createSftpTransport(conn, { mockStore: getMockStore(conn.id) });
        await transport.putAtomic(conn.outbound_path || '/outbound', finalFilename, Buffer.from(payloadOut, 'utf8'), {
          requireReadyMarker: Boolean(Number(conn.require_ready_marker)),
        });
        deliveredTransport = 'SFTP_PUSH';
        deliveryStatus = 'DELIVERED';
      }
    }

    const exportId = randomUUID();
    const now = new Date().toISOString();
    if (db.provider==='mssql') {
      await recordCompanySealedExport({db,user:req.user,sessionTokenHash:req.sessionTokenHash,exportId,connectionId:d.connectionId||null,pkg,deliveredTransport,deliveryStatus});
    } else {
      await db.scopedTransaction(req.user, async q => {
        await q(
          `INSERT INTO sealed_export_runs(
            id, tenant_id, company_id, connection_id, period_key, template_type, snapshot_version,
            previous_snapshot_version, is_retro_delta, row_count, unmapped_warning_count,
            checksum_sha256, delivered_transport, delivery_status, exported_by, exported_at
          ) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
          [
            exportId, tenantId, companyId, d.connectionId || null, pkg.periodKey, pkg.templateType,
            pkg.snapshotVersion, pkg.previousSnapshotVersion, pkg.isRetroDelta ? 1 : 0,
            pkg.rowCount, pkg.unmappedWarningCount, pkg.checksumSha256, deliveredTransport, deliveryStatus, req.user.id, now,
          ]
        );
        await audit(q, req.user, `integration.sealed_export_${deliveredTransport.toLowerCase()}`, `${exportId}:${pkg.periodKey}:${pkg.templateType}`);
      });
    }

    const body = {
      exportId,
      periodKey: pkg.periodKey,
      templateType: pkg.templateType,
      snapshotVersion: pkg.snapshotVersion,
      previousSnapshotVersion: pkg.previousSnapshotVersion,
      isRetroDelta: pkg.isRetroDelta,
      rowCount: pkg.rowCount,
      unmappedWarnings: pkg.unmappedWarnings,
      unmappedWarningCount: pkg.unmappedWarningCount,
      adminNote: pkg.adminNote,
      checksumSha256: pkg.checksumSha256,
      deliveredTransport,
      deliveryStatus,
      filename: finalFilename,
      csvText: d.connectionId ? undefined : payloadOut,
    };

    if (idemKey) {
      await saveIdempotencyRun(requestScopedDb(db,req.user).query, randomUUID(), companyId, '/api/integrations/exports/push', idemKey, payloadHash, 201, body).catch(() => {});
    }
    res.status(201).json(body);
  }));
}
