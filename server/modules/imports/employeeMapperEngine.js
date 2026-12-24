import { randomUUID } from 'node:crypto';
import { parseDateWithFormat } from '../../../shared/imports/csvUtils.js';
import { validateCustomFieldValue } from '../../../shared/imports/customFieldValidator.js';
import { advanceEmployeeCodeSeriesIfNeeded, createEmployment, defaultSiteFor, nextAvailableEmployeeCode, resolveEmployeeName } from '../../organization.js';
import { resolveInternalCode } from '../integrations/codeMappingsHelper.js';
import { buildEmployeeLookupMaps, isDeltaUnchanged, mergeWatermarks, projectRowByMapping } from './importHelpers.js';
import {expireSharedSessions} from '../../auth-session-scope.js';

function normEmail(v) { return String(v || '').trim().toLowerCase(); }
function todayYmd() { return new Date().toISOString().slice(0, 10); }

async function ensureMaster(q, companyId, cache, kind, nameOrCode, now) {
  const raw = String(nameOrCode || '').trim();
  if (!raw) return null;
  const key = `${kind}:${raw.toLowerCase()}`;
  if (cache.has(key)) return cache.get(key);
  const code = raw.toUpperCase().replace(/[^A-Z0-9_-]/g, '_').slice(0, 32) || 'GEN';
  const found = await q('SELECT id FROM org_masters WHERE company_id=? AND kind=? AND (LOWER(name)=LOWER(?) OR LOWER(code)=LOWER(?)) LIMIT 1', [companyId, kind, raw, code]);
  if (found.length) { cache.set(key, found[0].id); return found[0].id; }
  const id = randomUUID();
  await q('INSERT INTO org_masters(id,company_id,kind,code,name,status,created_at) VALUES(?,?,?,?,?,?,?)', [id, companyId, kind, code, raw.slice(0, 150), 'Active', now]);
  cache.set(key, id);
  return id;
}

export async function runEmployeesMapper(q, ctx, { records, mapping, cfDefs, dryRun }) {
  const { companyId, user, batchId, importMode, sourceSystem, dateFormat, purgeMode } = ctx;
  const maps = await buildEmployeeLookupMaps(q, companyId);
  const sites = await q('SELECT id, code, name FROM sites WHERE company_id=?', [companyId]);
  const siteByKey = new Map();
  for (const s of sites) {
    siteByKey.set(s.code.toLowerCase(), s.id);
    siteByKey.set(s.name.toLowerCase(), s.id);
  }
  const fallbackSiteId = sites[0]?.id || (dryRun ? null : await defaultSiteFor(q, companyId));
  const masterCache = new Map();
  const enabledCfs = cfDefs.filter(d => Number(d.is_enabled));
  const dlq = [];
  const pass2Queue = [];
  const seenEmployees = new Set();
  const previewRows = [];
  let createdCount = 0, updatedCount = 0, skippedCount = 0;
  const now = new Date().toISOString();
  const today = todayYmd();
  const extSource = sourceSystem && sourceSystem !== 'CSV' ? sourceSystem.toUpperCase() : 'CSV_HRIS';
  const origin = importMode === 'HISTORICAL_BACKFILL' ? 'HISTORICAL_IMPORT' : 'LIVE';

  for (const rec of records) {
    const { fields, customFields, relationships, watermarks } = projectRowByMapping(rec.data, mapping);
    const contact=ctx.starterShiftAssignments?String(rec.data.MobileOrEmail||fields.work_email||'').trim():String(fields.work_email||'').trim();
    const email = contact.includes('@')?normEmail(contact):'';
    if(ctx.starterShiftAssignments&&!email&&contact)fields.phone=contact;
    const fullName = String(fields.full_name || '').trim();
    const extId = String(fields.external_person_id || '').trim();
    const empCode = String(fields.employee_number || '').trim();
    const identifier = empCode || email || extId || `row:${rec.rowNumber}`;

    const validPhone=ctx.starterShiftAssignments&&empCode&&/^\+?[0-9][0-9 -]{7,18}$/.test(String(fields.phone||'').trim());
    if ((!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))&&!validPhone) {
      dlq.push({ rowNumber: rec.rowNumber, errorCode: 'INVALID_EMAIL', errorMessage: 'Valid work_email is required.', identifier, rawRow: rec.data });
      previewRows.push({ rowNumber: rec.rowNumber, action: 'ERROR', identifier, error: 'Valid work_email is required.' });
      continue;
    }
    if (!fullName) {
      dlq.push({ rowNumber: rec.rowNumber, errorCode: 'MISSING_NAME', errorMessage: 'Employee full name is required.', identifier, rawRow: rec.data });
      previewRows.push({ rowNumber: rec.rowNumber, action: 'ERROR', identifier, error: 'Employee full name is required.' });
      continue;
    }

    const hireDate = fields.hire_date ? (parseDateWithFormat(fields.hire_date, dateFormat) || parseDateWithFormat(fields.hire_date, 'YYYY-MM-DD')) : today;
    if (fields.hire_date && !hireDate) {
      dlq.push({ rowNumber: rec.rowNumber, errorCode: 'INVALID_DATE', errorMessage: `Invalid hire_date (${dateFormat}).`, identifier, rawRow: rec.data });
      previewRows.push({ rowNumber: rec.rowNumber, action: 'ERROR', identifier, error: `Invalid hire_date (${dateFormat}).` });
      continue;
    }
    const dob = fields.date_of_birth ? (parseDateWithFormat(fields.date_of_birth, dateFormat) || parseDateWithFormat(fields.date_of_birth, 'YYYY-MM-DD')) : null;
    if (fields.date_of_birth && !dob) {
      dlq.push({ rowNumber: rec.rowNumber, errorCode: 'INVALID_DOB', errorMessage: `Invalid date_of_birth (${dateFormat}).`, identifier, rawRow: rec.data });
      previewRows.push({ rowNumber: rec.rowNumber, action: 'ERROR', identifier, error: `Invalid date_of_birth (${dateFormat}).` });
      continue;
    }
    const exitDate = fields.exit_date ? (parseDateWithFormat(fields.exit_date, dateFormat) || parseDateWithFormat(fields.exit_date, 'YYYY-MM-DD')) : null;
    if (fields.exit_date && !exitDate) {
      dlq.push({ rowNumber: rec.rowNumber, errorCode: 'INVALID_EXIT_DATE', errorMessage: `Invalid exit_date (${dateFormat}).`, identifier, rawRow: rec.data });
      previewRows.push({ rowNumber: rec.rowNumber, action: 'ERROR', identifier, error: `Invalid exit_date (${dateFormat}).` });
      continue;
    }

    let cfErr = null;
    const cfValues = {};
    for (const def of enabledCfs) {
      if (customFields[def.slot_key] !== undefined || Number(def.is_required)) {
        const chk = validateCustomFieldValue(def, customFields[def.slot_key], dateFormat);
        if (!chk.ok) { cfErr = chk.error; break; }
        cfValues[def.slot_key] = chk.value;
      }
    }
    if (cfErr) {
      dlq.push({ rowNumber: rec.rowNumber, errorCode: 'CUSTOM_FIELD_INVALID', errorMessage: cfErr, identifier, rawRow: rec.data });
      previewRows.push({ rowNumber: rec.rowNumber, action: 'ERROR', identifier, error: cfErr });
      continue;
    }

    if (ctx.codeLookup) {
      if (fields.cost_center_code) {
        const mappedCc = resolveInternalCode(ctx.codeLookup, sourceSystem, 'COST_CENTER', fields.cost_center_code);
        if (mappedCc) fields.cost_center_code = mappedCc;
        else if (ctx.enforceCodeMappings) {
          const msg = `Unmapped COST_CENTER code "${fields.cost_center_code}". Map code in Code Mappings and retry.`;
          dlq.push({ rowNumber: rec.rowNumber, errorCode: 'UNMAPPED_COST_CENTER', errorMessage: msg, identifier, rawRow: rec.data });
          previewRows.push({ rowNumber: rec.rowNumber, action: 'ERROR', identifier, error: msg });
          continue;
        }
      }
      if (fields.base_site_code) fields.base_site_code = resolveInternalCode(ctx.codeLookup, sourceSystem, 'SITE', fields.base_site_code) || fields.base_site_code;
      if (fields.work_site_code) fields.work_site_code = resolveInternalCode(ctx.codeLookup, sourceSystem, 'SITE', fields.work_site_code) || fields.work_site_code;
      if (fields.department_name) fields.department_name = resolveInternalCode(ctx.codeLookup, sourceSystem, 'DEPARTMENT', fields.department_name) || fields.department_name;
      if (fields.worker_type) fields.worker_type = resolveInternalCode(ctx.codeLookup, sourceSystem, 'WORKER_TYPE', fields.worker_type) || fields.worker_type;
      if (fields.employment_status) fields.employment_status = resolveInternalCode(ctx.codeLookup, sourceSystem, 'EMPLOYMENT_STATUS', fields.employment_status) || fields.employment_status;
    }

    const matches = [
      extId && maps.byExtId.get(extId.toLowerCase()),
      email && maps.byEmail.get(email),
      empCode && maps.byCode.get(empCode.toLowerCase()),
    ].filter(Boolean);
    const existing = matches[0];
    const conflict = matches.some(match => match.id !== existing.id);
    if (existing && (conflict || seenEmployees.has(existing.id))) {
      const errorCode = conflict ? 'CONFLICTING_EMPLOYEE_IDS' : 'DUPLICATE_EMPLOYEE';
      const errorMessage = conflict
        ? 'Identifiers match different employees. Check employee code, email and external ID.'
        : 'Employee already appears in this file. Combine the rows and retry.';
      dlq.push({ rowNumber: rec.rowNumber, errorCode, errorMessage, identifier, rawRow: rec.data });
      previewRows.push({ rowNumber: rec.rowNumber, action: 'ERROR', identifier, error: errorMessage });
      continue;
    }
    if (existing && isDeltaUnchanged(existing.sync_watermarks_json, watermarks)) {
      seenEmployees.add(existing.id);
      skippedCount++;
      previewRows.push({ rowNumber: rec.rowNumber, action: 'SKIP_DELTA', identifier, summary: `${fullName} (delta unchanged)` });
      continue;
    }

    const isExitPastOrToday = Boolean(exitDate && exitDate <= today);
    const rawStatus = String(fields.employment_status || '').trim().toLowerCase();
    const status = isExitPastOrToday || rawStatus === 'separated' || rawStatus === 'terminated' || rawStatus === 'inactive' ? 'Separated' : 'Active';
    const action = existing ? 'UPDATE' : 'CREATE';
    if (action === 'CREATE') createdCount++; else updatedCount++;
    previewRows.push({ rowNumber: rec.rowNumber, action, identifier, summary: `${fullName} (${email}) · ${status}` });

    // Resolve links against the final email directory, including later CSV rows.
    const empId = existing ? existing.id : randomUUID();
    seenEmployees.add(empId);
    const mergedWm = mergeWatermarks(existing?.sync_watermarks_json, watermarks);
    const previousEmail = normEmail(existing?.email);
    if (email && previousEmail && email !== previousEmail) maps.byEmail.delete(previousEmail);
    const entry = { ...existing, id: empId, email: email || previousEmail, sync_watermarks_json: mergedWm };
    if (entry.email) maps.byEmail.set(entry.email, entry);
    if (extId && existing?.external_person_id) maps.byExtId.delete(existing.external_person_id.toLowerCase());
    if (extId) maps.byExtId.set(extId.toLowerCase(), entry);
    if (existing?.employee_number || empCode) maps.byCode.set((existing?.employee_number || empCode).toLowerCase(), entry);
    pass2Queue.push({ rowNumber: rec.rowNumber, empId, identifier, hireDate, relationships, rawRow: rec.data, preview: previewRows.at(-1) });
    if (dryRun) continue;

    const resolvedName = resolveEmployeeName({ displayName: fullName });
    const siteKey = String(fields.work_site_code || fields.base_site_code || '').trim().toLowerCase();
    const siteId = siteByKey.get(siteKey) || fallbackSiteId;
    const deptId = fields.department_name ? await ensureMaster(q, companyId, masterCache, 'department', fields.department_name, now) : null;
    const desigId = fields.designation ? await ensureMaster(q, companyId, masterCache, 'designation', fields.designation, now) : null;

    if (!existing) {
      let code = empCode;
      if (!code) { const nxt = await nextAvailableEmployeeCode(q, companyId); code = nxt.previewCode; }
      const cfCols = Object.keys(cfValues);
      await q(
        `INSERT INTO employees(id,company_id,employee_number,first_name,last_name,display_name,email,phone,work_mode_default,status,date_of_birth,birthday_mmdd,payroll_code,worker_type,base_site_code,work_site_code,cost_center_code,external_source,external_id_type,external_person_id,external_synced_at,sync_watermarks_json,import_batch_id,data_origin,created_at${cfCols.length ? ',' + cfCols.join(',') : ''})
         VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?${cfCols.map(() => ',?').join('')})`,
        [empId, companyId, code, resolvedName.firstName, resolvedName.lastName, resolvedName.displayName, email, fields.phone || null, fields.work_mode || 'Site', status, dob, dob ? dob.slice(5) : null, fields.payroll_code || null, fields.worker_type || null, fields.base_site_code || null, fields.work_site_code || null, fields.cost_center_code || null, extId || sourceSystem !== 'CSV' ? extSource : 'LOCAL', extId ? extSource : null, extId || null, now, mergedWm, batchId, origin, now, ...cfCols.map(k => cfValues[k])]
      );
      await advanceEmployeeCodeSeriesIfNeeded(q, companyId, code);
      await createEmployment(q, user, empId, { hireDate, siteId, departmentId: deptId, designationId: desigId });
      if (isExitPastOrToday) {
        await q("UPDATE employments SET end_date=?, end_reason='HRIS Exit Sync' WHERE employee_id=? AND company_id=? AND end_date IS NULL", [exitDate, empId, companyId]);
      }
    } else {
      const cfCols = Object.keys(cfValues);
      const cfSet = cfCols.map(k => `, ${k}=?`).join('');
      await q(
        `UPDATE employees SET first_name=?,last_name=?,display_name=?,email=?,phone=COALESCE(?,phone),status=?,date_of_birth=COALESCE(?,date_of_birth),payroll_code=COALESCE(?,payroll_code),worker_type=COALESCE(?,worker_type),base_site_code=COALESCE(?,base_site_code),work_site_code=COALESCE(?,work_site_code),cost_center_code=COALESCE(?,cost_center_code),external_source=?,external_id_type=COALESCE(?,external_id_type),external_person_id=COALESCE(?,external_person_id),external_synced_at=?,sync_watermarks_json=?,row_version=COALESCE(row_version,1)+1${cfSet} WHERE id=? AND company_id=?`,
        [resolvedName.firstName, resolvedName.lastName, resolvedName.displayName, email || existing.email || '', fields.phone || null, status, dob, fields.payroll_code || null, fields.worker_type || null, fields.base_site_code || null, fields.work_site_code || null, fields.cost_center_code || null, extId || sourceSystem !== 'CSV' ? extSource : (existing.external_source || 'LOCAL'), extId ? extSource : null, extId || null, now, mergedWm, ...cfCols.map(k => cfValues[k]), empId, companyId]
      );
      if (deptId || desigId) {
        await q('UPDATE employee_assignments SET department_id=COALESCE(?,department_id), designation_id=COALESCE(?,designation_id) WHERE employee_id=? AND company_id=? AND effective_to IS NULL', [deptId, desigId, empId, companyId]);
      }
      if (isExitPastOrToday) {
        await q("UPDATE employments SET end_date=?, end_reason='HRIS Exit Sync' WHERE employee_id=? AND company_id=? AND end_date IS NULL", [exitDate, empId, companyId]);
        const accts = await q('SELECT user_id FROM employee_accounts WHERE company_id=? AND employee_id=?', [companyId, empId]);
        for (const a of accts) {
          if (ctx.singleIdentityRouting) await expireSharedSessions(q,{companyId,userId:a.user_id});
          else if (ctx.provider === 'mssql') await q('EXEC dbo.inattend_revoke_user_sessions ?, ?', [a.user_id, companyId]);
          else await q('DELETE FROM sessions WHERE user_id=?', [a.user_id]);
        }
      }
    }
  }

  // Pass 2: Link person_relationships by lowercased email without blocking employee upserts
  for (const item of pass2Queue) {
    for (const [relType, emails] of Object.entries(item.relationships)) {
      for (const mgrEmail of emails) {
        const mgr = maps.byEmail.get(mgrEmail);
        if (!mgr || mgr.id === item.empId) {
          const errorCode = mgr ? 'SELF_MANAGER' : 'MANAGER_EMAIL_NOT_FOUND';
          const errorMessage = mgr ? 'An employee cannot manage themselves.' : `Manager email "${mgrEmail}" not found for ${relType} link.`;
          dlq.push({ rowNumber: item.rowNumber, errorCode, errorMessage, identifier: item.identifier, rawRow: item.rawRow });
          item.preview.error = [item.preview.error, errorMessage].filter(Boolean).join(' ');
          continue;
        }
        if (dryRun) continue;
        if (relType === 'PRIMARY') {
          await q(
            "UPDATE person_relationships SET effective_to=?,updated_at=? WHERE company_id=? AND employee_id=? AND relationship_type='PRIMARY' AND manager_employee_id<>? AND effective_to IS NULL",
            [today, now, companyId, item.empId, mgr.id]
          );
        }
        const existingRel = await q(
          'SELECT id FROM person_relationships WHERE company_id=? AND employee_id=? AND manager_employee_id=? AND relationship_type=?',
          [companyId, item.empId, mgr.id, relType]
        );
        if (existingRel.length) {
          await q(
            'UPDATE person_relationships SET effective_to=NULL,updated_at=?,import_batch_id=? WHERE company_id=? AND employee_id=? AND manager_employee_id=? AND relationship_type=?',
            [now, batchId, companyId, item.empId, mgr.id, relType]
          );
        } else {
          await q(
            `INSERT INTO person_relationships(id,company_id,employee_id,manager_employee_id,relationship_type,source,import_batch_id,effective_from,created_at,updated_at)
             VALUES(?,?,?,?,?,?,?,?,?,?)`,
            [randomUUID(), companyId, item.empId, mgr.id, relType, extSource, batchId, item.hireDate, now, now]
          );
        }
        if (relType === 'PRIMARY') {
          const existingLine = await q(
            'SELECT employee_id FROM reporting_lines WHERE employee_id=? AND company_id=?',
            [item.empId, companyId]
          );
          if (existingLine.length) {
            await q(
              'UPDATE reporting_lines SET manager_employee_id=? WHERE employee_id=? AND company_id=?',
              [mgr.id, item.empId, companyId]
            );
          } else {
            await q(
              'INSERT INTO reporting_lines(employee_id,company_id,manager_employee_id) VALUES(?,?,?)',
              [item.empId, companyId, mgr.id]
            );
          }
        }
      }
    }
  }

  let purgeDropWarning = null;
  if (purgeMode) {
    const activeCount = maps.rows.filter(r => r.status === 'Active').length;
    const validTotal = createdCount + updatedCount + skippedCount;
    if (activeCount > 0 && (validTotal === 0 || (activeCount - validTotal) / activeCount > 0.1)) {
      const dropPct = Math.round(((activeCount - validTotal) / activeCount) * 100);
      purgeDropWarning = `Full purge import affects ${validTotal} rows vs ${activeCount} active employees (${dropPct}% reduction exceeds 10% safety threshold).`;
    }
  }

  return { totalRows: records.length, createdCount, updatedCount, skippedCount, dlqCount: dlq.length, dlq, previewRows: previewRows.slice(0, 200), purgeDropWarning };
}
