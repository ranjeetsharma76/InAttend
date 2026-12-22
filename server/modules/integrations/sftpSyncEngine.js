import { randomUUID } from 'node:crypto';
import { autoSuggestMapping, BUILTIN_MAPPING_PROFILES } from '../../../shared/imports/canonicalTemplates.js';
import { parseCsv } from '../../../shared/imports/csvUtils.js';
import { isModuleActive } from '../flags/flagsCache.js';
import { loadCompanyCustomFieldDefs } from '../customFields/employeeCustomFieldsHelper.js';
import { runBackfillDataset } from '../imports/backfillDatasetsEngine.js';
import { runEmployeesMapper } from '../imports/employeeMapperEngine.js';
import { sha256Hex } from '../imports/importHelpers.js';
import { loadExternalCodeLookup } from './codeMappingsHelper.js';
import { decryptInboundPgp } from './pgpAdapter.js';
import { createSftpTransport } from './sftpTransport.js';
import { scheduledCompanyDb } from '../digest/scheduledCompanyDb.js';
import {discover} from '../../bootstrap-discovery.js';
import {requireEnabledConnection} from './archiveBoundary.js';
import {touchCompanyConnection,findDuplicateSyncRun,startCompanySyncRun,finishCompanySyncRun,insertCompanyDlqRow} from './companySyncAndExportService.js';

function sanitizeSyncFilename(name) {
  return String(name || '').trim();
}

async function resolveConnectionProfile(q, companyId, conn, headers) {
  if (conn.mapping_profile_id) {
    const builtin = BUILTIN_MAPPING_PROFILES.find(p => p.id === conn.mapping_profile_id);
    if (builtin) return builtin;
    const saved = await q('SELECT * FROM import_mapping_profiles WHERE id=? AND company_id=?', [conn.mapping_profile_id, companyId]);
    if (saved.length) {
      return {
        datasetType: saved[0].dataset_type,
        sourceSystem: saved[0].source_system,
        dateFormat: saved[0].date_format,
        mapping: JSON.parse(saved[0].mapping_json || '{}'),
      };
    }
  }
  const sourceDefault = BUILTIN_MAPPING_PROFILES.find(p => p.sourceSystem === conn.external_source);
  if (sourceDefault) return sourceDefault;
  return {
    datasetType: 'EMPLOYEES',
    sourceSystem: conn.external_source || 'GENERIC',
    dateFormat: 'YYYY-MM-DD',
    mapping: autoSuggestMapping(headers, 'EMPLOYEES'),
  };
}

export async function runConnectionInboundSync(db, user, conn, { mockStore, auditNote = 'Scheduled SFTP sync', auditFn } = {}) {
  requireEnabledConnection(conn);
  const companyId = conn.company_id || user.company_id;
  const tenantId = conn.tenant_id || user.tenant_id||user.home_company_id|| companyId;
  const transport = createSftpTransport(conn, { mockStore });
  const inboundDir = conn.inbound_path || '/inbound';
  const archiveDir = conn.archive_path || '/archive';

  const entries = await transport.list(inboundDir);
  const entryNames = new Set(entries.map(e => e.name));
  const candidates = entries.filter(e => {
    const n = e.name.toLowerCase();
    if (n.endsWith('.tmp') || n.endsWith('.part') || n.endsWith('.uploading') || n.endsWith('.ready')) return false;
    if (!n.endsWith('.csv') && !n.endsWith('.csv.pgp')) return false;
    if (!Number(conn.require_ready_marker)) return true;
    const baseReady = n.endsWith('.csv.pgp') ? `${e.name.slice(0, -4)}.ready` : '';
    return entryNames.has(`${e.name}.ready`) || (baseReady && entryNames.has(baseReady));
  });

  const now = new Date().toISOString();
  if (db.provider === 'mssql'&&!db.singleIdentityRouting) {
    await db.transaction(q => touchCompanyConnection(q, { tenant: tenantId, company: companyId, id: conn.id, kind: 'CHECK', now }));
  } else {
    await db.query('UPDATE integration_connections SET last_checked_at=? WHERE id=? AND tenant_id=? AND (company_id IS NULL OR company_id=?)', [now, conn.id, tenantId, companyId]);
  }
  if (!candidates.length) {
    return { processedFiles: 0, skippedDuplicates: 0, runs: [], message: 'No ready inbound CSV files found.' };
  }

  const runs = [];
  let processedFiles = 0;
  let skippedDuplicates = 0;

  for (const file of candidates) {
    const startedAt = new Date().toISOString();
    const remotePath = `${inboundDir.replace(/\/$/, '')}/${sanitizeSyncFilename(file.name)}`;
    const rawBuf = await transport.get(remotePath);
    const isPgp = file.name.toLowerCase().endsWith('.pgp') || Boolean(Number(conn.pgp_enabled));
    const csvText = isPgp
      ? await decryptInboundPgp(rawBuf, { privateKeyRef: conn.pgp_private_key_ref })
      : rawBuf.toString('utf8');

    const checksum = sha256Hex(csvText);
    const dup = db.provider === 'mssql'&&!db.singleIdentityRouting
      ? await db.transaction(q => findDuplicateSyncRun(q, { tenant: tenantId, company: companyId, checksum }))
      : await db.query(
          "SELECT id FROM integration_sync_runs WHERE company_id=? AND source_checksum_sha256=? AND status='COMMITTED' LIMIT 1",
          [companyId, checksum]
        );
    if (dup.length) {
      await transport.moveToArchive(remotePath, archiveDir, file.name);
      if (entryNames.has(`${file.name}.ready`)) {
        await transport.moveToArchive(`${remotePath}.ready`, archiveDir, `${file.name}.ready`);
      }
      skippedDuplicates++;
      runs.push({ filename: file.name, skippedDuplicate: true, existingBatchId: dup[0].id, checksum });
      continue;
    }

    const parsed = parseCsv(csvText);
    const batchId = randomUUID();
    const finishedAt = new Date().toISOString();
    let resRun = { totalRows: 0, createdCount: 0, updatedCount: 0, skippedCount: 0, dlqCount: 0, dlq: [] };

    await db.transaction(async q => {
      const profile = await resolveConnectionProfile(q, companyId, conn, parsed.headers);
      const cfDefs = await loadCompanyCustomFieldDefs(q, companyId);
      const codeLookup = await loadExternalCodeLookup(q, tenantId, companyId,db);

      if (db.provider === 'mssql'&&!db.singleIdentityRouting) {
        await startCompanySyncRun(q, {
          tenant: tenantId, company: companyId, id: batchId, connectionId: conn.id,
          transport: 'SFTP_AUTO', remoteFilename: file.name, pgpEncrypted: isPgp, fileSizeBytes: rawBuf.length,
          datasetType: profile.datasetType || 'EMPLOYEES', importMode: 'LIVE',
          sourceSystem: profile.sourceSystem || conn.external_source, sourceFilename: file.name,
          checksum, dateFormat: profile.dateFormat || 'YYYY-MM-DD', auditNote, actor: user.id, now: startedAt,
        });
      } else {
        await q(
          `INSERT INTO integration_sync_runs(
            id, company_id, tenant_id, connection_id, transport, remote_filename, pgp_encrypted, file_size_bytes,
            dataset_type, import_mode, source_system, source_filename, source_checksum_sha256, date_format,
            status, audit_note, started_at, created_by, created_at
          ) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,'RUNNING',?,?,?,?)`,
          [
            batchId, companyId, tenantId, conn.id, 'SFTP_AUTO', file.name, isPgp ? 1 : 0, rawBuf.length,
            profile.datasetType || 'EMPLOYEES', 'LIVE', profile.sourceSystem || conn.external_source,
            file.name, checksum, profile.dateFormat || 'YYYY-MM-DD', auditNote, startedAt, user.id, startedAt,
          ]
        );
      }

      const ctx = {
        companyId, provider: db.provider, singleIdentityRouting:db.singleIdentityRouting, user, batchId, importMode: 'LIVE', sourceSystem: profile.sourceSystem || conn.external_source,
        dateFormat: profile.dateFormat || 'YYYY-MM-DD', cutoverDate: null, overrideCutover: false,
        attendanceMode: 'RECALCULATE_OPEN', purgeMode: false, codeLookup, enforceCodeMappings: true,
      };
      resRun = (profile.datasetType || 'EMPLOYEES') === 'EMPLOYEES'
        ? await runEmployeesMapper(q, ctx, { records: parsed.records, mapping: profile.mapping, cfDefs, dryRun: false })
        : await runBackfillDataset(q, ctx, { datasetType: profile.datasetType, records: parsed.records, mapping: profile.mapping, dryRun: false });

      if (db.provider === 'mssql'&&!db.singleIdentityRouting) {
        await finishCompanySyncRun(q, {
          tenant: tenantId, company: companyId, id: batchId,
          totalRows: resRun.totalRows, createdCount: resRun.createdCount, updatedCount: resRun.updatedCount,
          skippedCount: resRun.skippedCount, dlqCount: resRun.dlqCount, now: finishedAt,
        });
        for (const item of resRun.dlq) {
          await insertCompanyDlqRow(q, {
            tenant: tenantId, company: companyId, id: randomUUID(), syncRunId: batchId,
            rowNumber: item.rowNumber, errorCode: item.errorCode, errorMessage: item.errorMessage,
            identifier: item.identifier, rawRowJson: JSON.stringify(item.rawRow || {}), now: finishedAt,
          });
        }
        await touchCompanyConnection(q, { tenant: tenantId, company: companyId, id: conn.id, kind: 'SUCCESS', now: finishedAt });
      } else {
        await q(
          `UPDATE integration_sync_runs
           SET status='COMMITTED', total_rows=?, created_count=?, updated_count=?, skipped_count=?, dlq_count=?, finished_at=?
           WHERE id=? AND company_id=?`,
          [resRun.totalRows, resRun.createdCount, resRun.updatedCount, resRun.skippedCount, resRun.dlqCount, finishedAt, batchId, companyId]
        );
        for (const item of resRun.dlq) {
          await q(
            'INSERT INTO integration_dlq(id,company_id,sync_run_id,row_number,error_code,error_message,identifier,raw_row_json,resolved,resolution_status,created_at) VALUES(?,?,?,?,?,?,?,?,0,\'OPEN\',?)',
            [randomUUID(), companyId, batchId, item.rowNumber, item.errorCode, item.errorMessage.slice(0, 500), item.identifier?.slice(0, 190) || null, JSON.stringify(item.rawRow || {}), finishedAt]
          );
        }
        await q('UPDATE integration_connections SET last_success_at=?, last_checked_at=? WHERE id=? AND tenant_id=? AND (company_id IS NULL OR company_id=?)', [finishedAt, finishedAt, conn.id, tenantId, companyId]);
      }
      if (auditFn) await auditFn(q, user, 'integration.sftp_sync_committed', `${conn.id}:${file.name}`);
    });

    await transport.moveToArchive(remotePath, archiveDir, file.name);
    if (entryNames.has(`${file.name}.ready`)) {
      await transport.moveToArchive(`${remotePath}.ready`, archiveDir, `${file.name}.ready`);
    }
    const baseReady = file.name.toLowerCase().endsWith('.csv.pgp') ? `${file.name.slice(0, -4)}.ready` : '';
    if (baseReady && entryNames.has(baseReady)) {
      await transport.moveToArchive(`${inboundDir.replace(/\/$/, '')}/${baseReady}`, archiveDir, baseReady);
    }

    processedFiles++;
    runs.push({ batchId, filename: file.name, checksum, pgpEncrypted: isPgp, ...resRun });
  }

  return { processedFiles, skippedDuplicates, runs };
}

export async function checkMissingFileDeadMansSwitch(db, { nowMs = Date.now(), companyId = null, tenantId = null } = {}) {
  const rows = await discover(db,companyId?'sftpCompanyCandidates':'sftpCandidates',companyId?[companyId,tenantId||companyId]:[]);

  const alerts = [];
  const nowIso = new Date(nowMs).toISOString();

  for (const candidate of rows) {
    let companyIds = candidate.scopedCompanyIds || [candidate.company_id || companyId || candidate.tenant_id];
    if (db.trustedTenantRouting && !candidate.scopedCompanyIds && !candidate.company_id && !companyId) {
      // The bootstrap function exposes only members of an active tenant with
      // this enabled tenant-wide SFTP connection. Each principal is rechecked below.
      const memberships = await discover(db,'sftpTenantMembers',[candidate.tenant_id,candidate.id]);
      companyIds = memberships.map(row => row.company_id);
      if (!companyIds.length) throw new Error('No active company is registered for a tenant-wide integration.');
    }
    let cid, companyDb;
    for (const id of companyIds) {
      const scoped = scheduledCompanyDb(db, id);
      await scoped.assertStoredTenant(candidate.tenant_id);
      if (await isModuleActive(scoped.query, candidate.tenant_id, id, 'INT_HRIS_SYNC')) {
        cid = id;
        companyDb = scoped;
        break;
      }
    }
    if (!companyDb) continue;
    const connections = await companyDb.query(
      `SELECT id,tenant_id,company_id,name,last_success_at,created_at,expected_interval_minutes,last_missing_alert_at,updated_by
       FROM integration_connections WHERE id=? AND tenant_id=? AND (company_id=? OR (company_id IS NULL AND tenant_id=?))
       AND is_enabled=1 AND transport='SFTP' AND direction IN ('INBOUND','BIDIRECTIONAL')`,
      [candidate.id, candidate.tenant_id, cid, candidate.tenant_id]
    );
    const conn = connections[0];
    if (!conn) continue;

    const baselineIso = conn.last_success_at || conn.created_at;
    const baselineMs = Date.parse(baselineIso || nowIso);
    const intervalMs = Math.max(15, Number(conn.expected_interval_minutes || 1440)) * 60_000;
    if (nowMs - baselineMs <= intervalMs) continue;

    const lastAlertMs = conn.last_missing_alert_at ? Date.parse(conn.last_missing_alert_at) : 0;
    if (lastAlertMs && lastAlertMs >= baselineMs) continue;

    await companyDb.transaction(async q => {
      if (db.provider === 'mssql'&&!db.singleIdentityRouting) {
        await touchCompanyConnection(q, { tenant: conn.tenant_id, company: cid, id: conn.id, kind: 'MISSING_ALERT', now: nowIso });
      } else {
        await q('UPDATE integration_connections SET last_missing_alert_at=? WHERE id=? AND tenant_id=? AND (company_id=? OR (company_id IS NULL AND tenant_id=?))', [nowIso, conn.id, conn.tenant_id, cid, conn.tenant_id]);
      }
      await q(
        'INSERT INTO audit_events(id,company_id,actor_id,action,target_id,occurred_at) VALUES(?,?,?,?,?,?)',
        [randomUUID(), cid, conn.updated_by || 'system', 'integration.missing_file_alert', `${conn.id}:${conn.name}`, nowIso]
      );
    });
    alerts.push({ connectionId: conn.id, name: conn.name, companyId: cid, overdueMinutes: Math.round((nowMs - baselineMs) / 60_000) });
  }
  return alerts;
}

export function startIntegrationScheduler(db) {
  if (process.env.NODE_ENV === 'test') return () => {};
  const timer = setInterval(() => {
    checkMissingFileDeadMansSwitch(db).catch(() => {});
  }, 15 * 60 * 1000);
  timer.unref?.();
  return () => clearInterval(timer);
}
