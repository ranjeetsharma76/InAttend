import { createHash } from 'node:crypto';
import { CF_SLOTS } from '../../../shared/imports/customFieldValidator.js';
import { parseTimestampWatermark, splitDelimitedList } from '../../../shared/imports/csvUtils.js';

export function sha256Hex(text) {
  return createHash('sha256').update(String(text || ''), 'utf8').digest('hex');
}

export function buildDelimiterRegex(delimiterStr) {
  const raw = String(delimiterStr || ';|,');
  const chars = [...new Set(raw.split('').filter(ch => ch !== '|'))];
  if (!chars.length) return /[;|,]/;
  const escaped = chars.map(c => c.replace(/[\\\]^-]/g, '\\$&')).join('');
  return new RegExp(`[${escaped}]`);
}

export function projectRowByMapping(rawData, mapping) {
  const fields = {};
  const customFields = {};
  const relationships = { PRIMARY: [], LOCAL_SITE: [], PR_ESCALATION: [], MATRIX: [] };
  const watermarks = {};

  for (const [csvCol, rule] of Object.entries(mapping || {})) {
    const target = rule?.target || 'IGNORE';
    if (target === 'IGNORE') continue;
    const rawVal = rawData[csvCol];
    const strVal = rawVal === undefined || rawVal === null ? '' : String(rawVal).trim();

    if (target.startsWith('rel:')) {
      const relType = target.slice(4);
      if (!relationships[relType] || !strVal) continue;
      if (rule.isMultiValue || relType === 'MATRIX') {
        const rx = buildDelimiterRegex(rule.delimiter || ';|,');
        for (const item of splitDelimitedList(strVal, rx)) {
          relationships[relType].push(item.toLowerCase());
        }
      } else {
        relationships[relType].push(strVal.toLowerCase());
      }
      continue;
    }

    if (target.startsWith('wm:')) {
      const wmKey = target.slice(3);
      const parsed = parseTimestampWatermark(strVal);
      if (parsed) watermarks[wmKey] = parsed;
      continue;
    }

    if (CF_SLOTS.includes(target)) {
      customFields[target] = strVal;
      continue;
    }

    fields[target] = strVal;
  }

  return { fields, customFields, relationships, watermarks };
}

export function isDeltaUnchanged(prevJson, incomingWatermarks) {
  const keys = Object.keys(incomingWatermarks || {});
  if (!keys.length || !prevJson) return false;
  let prev = {};
  try {
    prev = JSON.parse(prevJson) || {};
  } catch {
    return false;
  }
  for (const k of keys) {
    const inc = incomingWatermarks[k];
    const old = prev[k];
    if (!old || inc > old) return false;
  }
  return true;
}

export function mergeWatermarks(prevJson, incomingWatermarks) {
  let prev = {};
  try {
    if (prevJson) prev = JSON.parse(prevJson) || {};
  } catch {
    prev = {};
  }
  return JSON.stringify({ ...prev, ...incomingWatermarks });
}

export async function checkIdempotencyRun(q, companyId, endpoint, idemKey, payloadHash) {
  if (!idemKey) return null;
  const rows = await q(
    'SELECT response_status, response_json FROM api_idempotency_keys WHERE company_id=? AND endpoint=? AND idem_key=?',
    [companyId, endpoint, idemKey]
  );
  if (!rows.length) return null;
  const stored = JSON.parse(rows[0].response_json);
  if (stored.payloadHash && stored.payloadHash !== payloadHash) {
    throw Object.assign(
      new Error('Idempotency-Key was already used with a different import payload.'),
      { status: 409, code: 'IDEMPOTENCY_CONFLICT' }
    );
  }
  return { status: Number(rows[0].response_status || 200), body: stored.body };
}

export async function saveIdempotencyRun(q, id, companyId, endpoint, idemKey, payloadHash, status, body) {
  if (!idemKey) return;
  await q(
    'INSERT INTO api_idempotency_keys(id, company_id, endpoint, idem_key, response_status, response_json, created_at) VALUES(?,?,?,?,?,?,?)',
    [id, companyId, endpoint, idemKey, status, JSON.stringify({ payloadHash, body }), new Date().toISOString()]
  );
}

export async function assertNoDuplicateChecksum(q, companyId, checksum) {
  const existing = await q(
    "SELECT id, dataset_type, created_at FROM integration_sync_runs WHERE company_id=? AND source_checksum_sha256=? AND status='COMMITTED' LIMIT 1",
    [companyId, checksum]
  );
  if (existing.length) {
    throw Object.assign(
      new Error(`This exact file (SHA-256 ${checksum.slice(0, 12)}…) was already committed in batch ${existing[0].id}.`),
      { status: 409, code: 'DUPLICATE_IMPORT_FILE' }
    );
  }
}

export async function buildEmployeeLookupMaps(q, companyId) {
  const rows = await q(
    `SELECT id, employee_number, email, external_source, external_person_id, payroll_code, status, sync_watermarks_json
     FROM employees
     WHERE company_id=?`,
    [companyId]
  );
  const byCode = new Map();
  const byEmail = new Map();
  const byExtId = new Map();
  const byPayroll = new Map();
  for (const r of rows) {
    if (r.employee_number) byCode.set(String(r.employee_number).toLowerCase(), r);
    if (r.email) byEmail.set(String(r.email).toLowerCase(), r);
    if (r.external_person_id) byExtId.set(String(r.external_person_id).toLowerCase(), r);
    if (r.payroll_code) byPayroll.set(String(r.payroll_code).toLowerCase(), r);
  }
  return { rows, byCode, byEmail, byExtId, byPayroll };
}

export function resolveEmpFromMaps(maps, identifier) {
  const key = String(identifier || '').trim().toLowerCase();
  if (!key) return null;
  return maps.byCode.get(key) || maps.byEmail.get(key) || maps.byExtId.get(key) || maps.byPayroll.get(key) || null;
}
