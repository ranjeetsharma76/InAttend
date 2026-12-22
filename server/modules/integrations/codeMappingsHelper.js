import { randomUUID } from 'node:crypto';
import { EXTERNAL_SOURCES } from '../../../shared/integrations/constants.js';

const fail = (message, status, code) => Object.assign(new Error(message), { status, code });

export async function loadExternalCodeLookup(q, tenantId, companyId, db = {}) {
  if(db.provider==='mssql'&&(!Number.isSafeInteger(db.schemaVersion)||db.schemaVersion<128))throw fail('Scoped mapping lookup requires a verified database upgrade.',409,'MAPPING_SCOPE_UNAVAILABLE');
  const rows = db.provider==='mssql'&&!db.singleIdentityRouting ? await q('EXEC dbo.inattend_company_mapping_active ?,?', [tenantId,companyId]) : await q(
    `SELECT id, tenant_id, company_id, external_source, category, external_code, internal_code, is_active, row_version, updated_at
     FROM external_code_mappings
     WHERE tenant_id=? AND (company_id IS NULL OR company_id=?) AND is_active=1`,
    [tenantId, companyId]
  );

  if(db.provider==='mssql'&&rows.some(r=>String(r.tenant_id).toLowerCase()!==String(tenantId).toLowerCase()||(r.company_id!==null&&String(r.company_id).toLowerCase()!==String(companyId).toLowerCase())||Number(r.is_active)!==1))throw new Error('Invalid scoped mapping lookup result.');

  // Company-specific rows override tenant-wide (company_id IS NULL) rows
  const extToInt = new Map();
  const intToExt = new Map();

  const sorted = [...rows].sort((a, b) => (a.company_id ? 1 : 0) - (b.company_id ? 1 : 0));
  for (const r of sorted) {
    const src = String(r.external_source || '').toUpperCase();
    const cat = String(r.category || '').toUpperCase();
    const extKey = `${src}|${cat}|${String(r.external_code).trim().toLowerCase()}`;
    const intKey = `${src}|${cat}|${String(r.internal_code).trim().toLowerCase()}`;
    extToInt.set(extKey, r.internal_code);
    intToExt.set(intKey, r.external_code);
  }

  return { rows, extToInt, intToExt };
}

export function resolveInternalCode(lookup, source, category, externalCode) {
  const clean = String(externalCode || '').trim();
  if (!clean) return null;
  const key = `${String(source || '').toUpperCase()}|${String(category || '').toUpperCase()}|${clean.toLowerCase()}`;
  return lookup.extToInt.get(key) || null;
}

export function resolveExternalCode(lookup, source, category, internalCode) {
  const clean = String(internalCode || '').trim();
  if (!clean) return null;
  const key = `${String(source || '').toUpperCase()}|${String(category || '').toUpperCase()}|${clean.toLowerCase()}`;
  return lookup.intToExt.get(key) || null;
}

export async function upsertCodeMapping(q, user, input) {
  const tenantId = user.tenant_id||user.home_company_id|| user.company_id;
  const targetCompanyId = input.scope === 'company' ? user.company_id : null;
  const now = new Date().toISOString();
  const id = randomUUID();

  const dup = targetCompanyId
    ? await q(
        'SELECT id FROM external_code_mappings WHERE tenant_id=? AND company_id=? AND external_source=? AND category=? AND external_code=?',
        [tenantId, targetCompanyId, input.externalSource, input.category, input.externalCode]
      )
    : await q(
        'SELECT id FROM external_code_mappings WHERE tenant_id=? AND company_id IS NULL AND external_source=? AND category=? AND external_code=?',
        [tenantId, input.externalSource, input.category, input.externalCode]
      );

  if (dup.length) {
    throw fail(`Mapping already exists for ${input.externalSource} / ${input.category} / "${input.externalCode}".`, 409, 'DUPLICATE_MAPPING');
  }

  await q(
    `INSERT INTO external_code_mappings(id, tenant_id, company_id, external_source, category, external_code, internal_code, is_active, row_version, updated_by, updated_at)
     VALUES(?,?,?,?,?,?,?,?,1,?,?)`,
    [id, tenantId, targetCompanyId, input.externalSource, input.category, input.externalCode, input.internalCode, input.isActive ? 1 : 0, user.id, now]
  );

  return {
    id,
    tenantId,
    companyId: targetCompanyId,
    externalSource: input.externalSource,
    category: input.category,
    externalCode: input.externalCode,
    internalCode: input.internalCode,
    isActive: Boolean(input.isActive),
    rowVersion: 1,
    updatedAt: now,
  };
}

export async function detectUnmappedCandidates(q, tenantId, companyId, db = {}) {
  if(db.provider==='mssql'&&(!Number.isSafeInteger(db.schemaVersion)||db.schemaVersion<129))throw fail('Scoped candidate lookup requires a verified database upgrade.',409,'MAPPING_SCOPE_UNAVAILABLE');
  const lookup = await loadExternalCodeLookup(q, tenantId, companyId,db);
  const candidates = new Map();

  const scopedRows=db.provider==='mssql'&&!db.singleIdentityRouting?await q('EXEC dbo.inattend_company_unmapped_candidates ?,?',[tenantId,companyId]):null;
  if(scopedRows&&(!Array.isArray(scopedRows)||scopedRows.length>200||scopedRows.some(r=>!['dlq','employee'].includes(r.kind)||typeof r.company_id!=='string'||r.company_id.toLowerCase()!==companyId.toLowerCase())))throw new Error('Invalid scoped candidate lookup result.');
  const dlqRows = scopedRows ? scopedRows.filter(r=>r.kind==='dlq') : await q(
    `SELECT d.error_code, d.error_message, d.raw_row_json, r.source_system
     FROM integration_dlq d
     JOIN integration_sync_runs r ON r.id=d.sync_run_id AND r.company_id=d.company_id
     WHERE d.company_id=? AND d.resolved=0 AND d.error_code LIKE 'UNMAPPED_%'
     ORDER BY d.created_at DESC LIMIT 100`,
    [companyId]
  );

  for (const row of dlqRows) {
    const category = row.error_code.replace(/^UNMAPPED_/, '');
    const source = EXTERNAL_SOURCES.includes(row.source_system) ? row.source_system : 'GENERIC';
    const match = String(row.error_message || '').match(/"([^"]+)"/);
    const code = match?.[1]?.trim();
    if (!code) continue;
    if (!resolveInternalCode(lookup, source, category, code)) {
      const key = `${source}|${category}|${code}`;
      candidates.set(key, {
        externalSource: source,
        category,
        code,
        direction: 'INBOUND',
        sourceLabel: 'DLQ Queue',
      });
    }
  }

  const empCcs = scopedRows ? scopedRows.filter(r=>r.kind==='employee') : await q(
    `SELECT DISTINCT cost_center_code, external_source
     FROM employees
     WHERE company_id=? AND cost_center_code IS NOT NULL AND cost_center_code<>'' LIMIT 100`,
    [companyId]
  );
  for (const e of empCcs) {
    const src = EXTERNAL_SOURCES.includes(e.external_source) ? e.external_source : 'SUCCESSFACTORS';
    if (!resolveExternalCode(lookup, src, 'COST_CENTER', e.cost_center_code)) {
      const key = `${src}|COST_CENTER|${e.cost_center_code}`;
      if (!candidates.has(key)) {
        candidates.set(key, {
          externalSource: src,
          category: 'COST_CENTER',
          code: e.cost_center_code,
          direction: 'OUTBOUND',
          sourceLabel: 'Employee Cost Center',
        });
      }
    }
  }

  return [...candidates.values()];
}
