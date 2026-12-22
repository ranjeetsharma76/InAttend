import { z } from 'zod';
import { BUILTIN_MAPPING_PROFILES, autoSuggestMapping } from '../../../shared/imports/canonicalTemplates.js';
import { buildCsv } from '../../../shared/imports/csvUtils.js';
import { loadCompanyCustomFieldDefs } from '../customFields/employeeCustomFieldsHelper.js';
import { runBackfillDataset } from '../imports/backfillDatasetsEngine.js';
import { runEmployeesMapper } from '../imports/employeeMapperEngine.js';
import { requireModule } from '../flags/requireModule.js';
import { loadExternalCodeLookup } from './codeMappingsHelper.js';
import { requestScopedDb } from '../../db-scoped-view.js';
import {readCompanyDlq} from './companyDlqReadService.js';
import {listOpenDlqCandidates,getCompanySyncRun,dismissCompanyDlqItem,recordCompanyDlqRetryItem} from './companyDlqAndExportOpsService.js';

const fail = (message, status, code) => Object.assign(new Error(message), { status, code });

async function retryDlqRows(db, user, rows, audit, sessionTokenHash = null) {
  const companyId = user.company_id;
  const tenantId = user.tenant_id||user.home_company_id|| companyId;
  const now = new Date().toISOString();
  let resolvedCount = 0;
  let failedCount = 0;

  await db.scopedTransaction(user,async q => {
    const cfDefs = await loadCompanyCustomFieldDefs(q, companyId);
    const codeLookup = await loadExternalCodeLookup(q, tenantId, companyId,db);

    const byRun = new Map();
    for (const r of rows) {
      if (!byRun.has(r.sync_run_id)) byRun.set(r.sync_run_id, []);
      byRun.get(r.sync_run_id).push(r);
    }

    for (const [runId, group] of byRun.entries()) {
      const run = db.provider==='mssql'
        ? await getCompanySyncRun(q,{tenant:tenantId,company:companyId,runId,singleIdentityRouting:db.singleIdentityRouting})
        : (await q('SELECT * FROM integration_sync_runs WHERE id=? AND company_id=?', [runId, companyId]))[0];
      if (!run) continue;
      const records = group.map(item => ({ rowNumber: item.row_number, data: JSON.parse(item.raw_row_json || '{}') }));
      const headers = records[0] ? Object.keys(records[0].data) : [];

      const profile = BUILTIN_MAPPING_PROFILES.find(p => p.sourceSystem === run.source_system && p.datasetType === run.dataset_type)
        || { datasetType: run.dataset_type, sourceSystem: run.source_system, dateFormat: run.date_format || 'YYYY-MM-DD', mapping: autoSuggestMapping(headers, run.dataset_type, cfDefs) };

      const ctx = {
        companyId, user, batchId: runId, importMode: run.import_mode || 'LIVE', singleIdentityRouting:db.singleIdentityRouting,
        sourceSystem: run.source_system || 'CSV', provider: db.provider, dateFormat: run.date_format || 'YYYY-MM-DD',
        cutoverDate: run.cutover_date || null, overrideCutover: false,
        attendanceMode: run.attendance_mode || 'RECALCULATE_OPEN', purgeMode: false,
        codeLookup, enforceCodeMappings: Boolean(run.connection_id) || group.some(g => String(g.error_code).startsWith('UNMAPPED_')),
      };

      const resRun = run.dataset_type === 'EMPLOYEES'
        ? await runEmployeesMapper(q, ctx, { records, mapping: profile.mapping, cfDefs, dryRun: false })
        : await runBackfillDataset(q, ctx, { datasetType: run.dataset_type, records, mapping: profile.mapping, dryRun: false });

      const failedByRow = new Map(resRun.dlq.map(d => [d.rowNumber, d]));
      for (const item of group) {
        const err = failedByRow.get(item.row_number);
        if (db.provider==='mssql') {
          if (err) {
            failedCount++;
            await recordCompanyDlqRetryItem(q,{sessionTokenHash,tenant:tenantId,company:companyId,actor:user.id,id:item.id,resolved:false,errorCode:err.errorCode,errorMessage:err.errorMessage,now,singleIdentityRouting:db.singleIdentityRouting});
          } else {
            resolvedCount++;
            await recordCompanyDlqRetryItem(q,{sessionTokenHash,tenant:tenantId,company:companyId,actor:user.id,id:item.id,resolved:true,now,singleIdentityRouting:db.singleIdentityRouting});
          }
          continue;
        }
        if (err) {
          failedCount++;
          await q(
            'UPDATE integration_dlq SET error_code=?, error_message=?, retry_count=COALESCE(retry_count,0)+1 WHERE id=? AND company_id=?',
            [err.errorCode, err.errorMessage.slice(0, 500), item.id, companyId]
          );
        } else {
          resolvedCount++;
          await q(
            "UPDATE integration_dlq SET resolved=1, resolution_status='RETRIED', resolution_reason='Resolved on retry', resolved_by=?, resolved_at=?, retry_count=COALESCE(retry_count,0)+1 WHERE id=? AND company_id=?",
            [user.id, now, item.id, companyId]
          );
        }
      }

      if (db.provider!=='mssql') {
        const openRows = await q('SELECT COUNT(*) AS n FROM integration_dlq WHERE company_id=? AND sync_run_id=? AND resolved=0', [companyId, runId]);
        await q('UPDATE integration_sync_runs SET dlq_count=? WHERE id=? AND company_id=?', [Number(openRows[0]?.n || 0), runId, companyId]);
      }
    }

    await audit(q, user, 'integration.dlq_retried', `${resolvedCount} resolved, ${failedCount} failed`);
  });

  return { resolvedCount, failedCount };
}

export function registerDlqRoutes(app, { db, auth, can, wrap, audit }) {
  const canDlq = can('people.write', 'attendance.write', 'company.configure');
  const gateHris = requireModule(db, 'INT_HRIS_SYNC');

  // Static subpaths registered BEFORE /:id
  app.get('/api/integrations/dlq', auth, gateHris, canDlq, wrap(async (req, res) => {
    const status = String(req.query.status || 'OPEN').toUpperCase();
    const errorCode = typeof req.query.errorCode === 'string' ? req.query.errorCode.trim() : '';
    const syncRunId = typeof req.query.syncRunId === 'string' ? req.query.syncRunId.trim() : '';
    if(db.provider==='mssql')return res.json({items:await readCompanyDlq({db,user:req.user,status,errorCode,syncRunId})});
    const where = ['d.company_id=?'];
    const args = [req.user.company_id];

    if (status === 'OPEN') where.push('d.resolved=0');
    else if (status === 'RETRIED') where.push("d.resolution_status='RETRIED'");
    else if (status === 'DISMISSED') where.push("d.resolution_status='DISMISSED'");
    if (errorCode) { where.push('d.error_code=?'); args.push(errorCode); }
    if (syncRunId) { where.push('d.sync_run_id=?'); args.push(syncRunId); }

    const items = await requestScopedDb(db,req.user).query(
      `SELECT d.id, d.sync_run_id, d.row_number, d.error_code, d.error_message, d.identifier, d.raw_row_json,
              d.resolved, d.resolution_status, d.resolution_reason, d.resolved_at, d.retry_count, d.created_at,
              r.source_system, r.dataset_type, r.source_filename
       FROM integration_dlq d
       JOIN integration_sync_runs r ON r.id=d.sync_run_id AND r.company_id=d.company_id
       WHERE ${where.join(' AND ')}
       ORDER BY d.created_at DESC, d.row_number ASC LIMIT 250`,
      args
    );
    res.json({ items });
  }));

  app.get('/api/integrations/dlq.csv', auth, gateHris, canDlq, wrap(async (req, res) => {
    const items = db.provider==='mssql'?await readCompanyDlq({db,user:req.user,exportRows:true}):await requestScopedDb(db,req.user).query(
      `SELECT d.sync_run_id, d.row_number, d.error_code, d.identifier, d.error_message, d.resolution_status, d.raw_row_json
       FROM integration_dlq d WHERE d.company_id=? ORDER BY d.created_at DESC, d.row_number ASC LIMIT 500`,
      [req.user.company_id]
    );
    const csv = buildCsv(
      ['sync_run_id', 'row_number', 'error_code', 'identifier', 'error_message', 'resolution_status', 'raw_row_json'],
      items.map(i => [i.sync_run_id, i.row_number, i.error_code, i.identifier || '', i.error_message, i.resolution_status || 'OPEN', i.raw_row_json])
    );
    res.set('Content-Type', 'text/csv; charset=utf-8');
    res.set('Content-Disposition', 'attachment; filename="inattend-integration-dlq.csv"');
    res.send(csv);
  }));

  app.post('/api/integrations/dlq/retry-all', auth, gateHris, canDlq, wrap(async (req, res) => {
    const d = z.object({ syncRunId: z.string().uuid().optional(), errorCode: z.string().max(64).optional() }).optional().default({}).parse(req.body);
    let rows;
    if (db.provider==='mssql') {
      rows = await listOpenDlqCandidates({db,user:req.user,syncRunId:d.syncRunId||'',errorCode:d.errorCode||''});
    } else {
      const where = ['company_id=?', 'resolved=0'];
      const args = [req.user.company_id];
      if (d.syncRunId) { where.push('sync_run_id=?'); args.push(d.syncRunId); }
      if (d.errorCode) { where.push('error_code=?'); args.push(d.errorCode); }
      rows = await requestScopedDb(db,req.user).query(`SELECT * FROM integration_dlq WHERE ${where.join(' AND ')} ORDER BY row_number ASC`, args);
    }
    if (!rows.length) return res.json({ resolvedCount: 0, failedCount: 0, totalAttempted: 0 });
    const out = await retryDlqRows(db, req.user, rows, audit, req.sessionTokenHash);
    res.json({ totalAttempted: rows.length, ...out });
  }));

  app.post('/api/integrations/dlq/retry-selected', auth, gateHris, canDlq, wrap(async (req, res) => {
    const { ids } = z.object({ ids: z.array(z.string().uuid()).min(1).max(200) }).parse(req.body);
    let rows;
    if (db.provider==='mssql') {
      const wanted=new Set(ids.map(x=>x.toLowerCase()));
      rows=(await listOpenDlqCandidates({db,user:req.user})).filter(r=>wanted.has(String(r.id).toLowerCase()));
    } else {
      const marks = ids.map(() => '?').join(',');
      rows = await requestScopedDb(db,req.user).query(`SELECT * FROM integration_dlq WHERE company_id=? AND resolved=0 AND id IN (${marks}) ORDER BY row_number ASC`, [req.user.company_id, ...ids]);
    }
    if (!rows.length) throw fail('No open DLQ items matched selection.', 404, 'NOT_FOUND');
    const out = await retryDlqRows(db, req.user, rows, audit, req.sessionTokenHash);
    res.json({ totalAttempted: rows.length, ...out });
  }));

  app.post('/api/integrations/dlq/:id/dismiss', auth, gateHris, canDlq, wrap(async (req, res) => {
    const id = z.string().uuid().parse(req.params.id);
    const { reason } = z.object({ reason: z.string().trim().min(3).max(500) }).parse(req.body);
    if (db.provider==='mssql') {
      await dismissCompanyDlqItem({db,user:req.user,sessionTokenHash:req.sessionTokenHash,id,reason});
      return res.json({ ok: true, id, status: 'DISMISSED' });
    }
    const now = new Date().toISOString();
    await db.scopedTransaction(req.user,async q => {
      const rows = await q('SELECT sync_run_id FROM integration_dlq WHERE id=? AND company_id=?', [id, req.user.company_id]);
      if (!rows.length) throw fail('DLQ item not found.', 404, 'NOT_FOUND');
      await q(
        "UPDATE integration_dlq SET resolved=1, resolution_status='DISMISSED', resolution_reason=?, resolved_by=?, resolved_at=? WHERE id=? AND company_id=?",
        [reason, req.user.id, now, id, req.user.company_id]
      );
      const openRows = await q('SELECT COUNT(*) AS n FROM integration_dlq WHERE company_id=? AND sync_run_id=? AND resolved=0', [req.user.company_id, rows[0].sync_run_id]);
      await q('UPDATE integration_sync_runs SET dlq_count=? WHERE id=? AND company_id=?', [Number(openRows[0]?.n || 0), rows[0].sync_run_id, req.user.company_id]);
      await audit(q, req.user, 'integration.dlq_dismissed', `${id}:${reason.slice(0, 80)}`);
    });
    res.json({ ok: true, id, status: 'DISMISSED' });
  }));
}
