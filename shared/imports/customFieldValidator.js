import { parseDateWithFormat } from './csvUtils.js';

export const CF_SLOTS = [
  'cf_01', 'cf_02', 'cf_03', 'cf_04', 'cf_05',
  'cf_06', 'cf_07', 'cf_08', 'cf_09', 'cf_10',
];

export const CF_DATA_TYPES = ['TEXT', 'NUMBER', 'DATE', 'BOOLEAN', 'SELECT'];

export function parseSelectOptions(raw) {
  if (Array.isArray(raw)) return raw.map(x => String(x).trim()).filter(Boolean);
  if (typeof raw === 'string' && raw.trim()) {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed.map(x => String(x).trim()).filter(Boolean);
    } catch {
      return raw.split(/[,;\n]/).map(s => s.trim()).filter(Boolean);
    }
  }
  return [];
}

export function validateCustomFieldValue(def, rawValue, dateFormat = 'YYYY-MM-DD') {
  const str = rawValue === null || rawValue === undefined ? '' : String(rawValue).trim();
  if (!str) {
    if (def.is_required || def.isRequired) {
      return { ok: false, value: null, error: `${def.label || def.slot_key} is required.` };
    }
    return { ok: true, value: null, error: null };
  }

  const dataType = String(def.data_type || def.dataType || 'TEXT').toUpperCase();
  if (dataType === 'TEXT') {
    if (str.length > 500) return { ok: false, value: null, error: `${def.label || def.slot_key} exceeds 500 chars.` };
    return { ok: true, value: str, error: null };
  }
  if (dataType === 'NUMBER') {
    const num = Number(str.replace(/,/g, ''));
    if (!Number.isFinite(num)) {
      return { ok: false, value: null, error: `${def.label || def.slot_key} must be a valid number.` };
    }
    return { ok: true, value: String(num), error: null };
  }
  if (dataType === 'DATE') {
    const iso = parseDateWithFormat(str, dateFormat) || parseDateWithFormat(str, 'YYYY-MM-DD');
    if (!iso) {
      return { ok: false, value: null, error: `${def.label || def.slot_key} must be a valid date (${dateFormat}).` };
    }
    return { ok: true, value: iso, error: null };
  }
  if (dataType === 'BOOLEAN') {
    const low = str.toLowerCase();
    if (['1', 'true', 'yes', 'y'].includes(low)) return { ok: true, value: 'true', error: null };
    if (['0', 'false', 'no', 'n'].includes(low)) return { ok: true, value: 'false', error: null };
    return { ok: false, value: null, error: `${def.label || def.slot_key} must be true/false or yes/no.` };
  }
  if (dataType === 'SELECT') {
    const opts = parseSelectOptions(def.select_options_json ?? def.selectOptions);
    const match = opts.find(o => o.toLowerCase() === str.toLowerCase());
    if (!match) {
      return { ok: false, value: null, error: `${def.label || def.slot_key} must be one of: ${opts.join(', ') || 'configured options'}.` };
    }
    return { ok: true, value: match, error: null };
  }
  return { ok: false, value: null, error: `Unsupported custom field type ${dataType}.` };
}

export function maskSensitiveValue(value) {
  if (value === null || value === undefined || value === '') return null;
  const s = String(value);
  if (s.length <= 4) return '••••';
  return `${s.slice(0, 2)}${'•'.repeat(Math.min(6, s.length - 4))}${s.slice(-2)}`;
}

export function filterCustomFieldsForWorkspace(defs, employeeRow, { isManagerWorkspace = false, revealAllowed = false } = {}) {
  const out = [];
  for (const def of defs || []) {
    const enabled = Boolean(Number(def.is_enabled ?? def.isEnabled ?? 0));
    if (!enabled) continue;
    const mgrVisible = Boolean(Number(def.show_in_manager_workspace ?? def.showInManagerWorkspace ?? 0));
    if (isManagerWorkspace && !mgrVisible) continue;
    const slotKey = def.slot_key || def.slotKey;
    const rawVal = employeeRow ? (employeeRow[slotKey] ?? null) : null;
    const masked = Boolean(Number(def.is_sensitive_masked ?? def.isSensitiveMasked ?? 0));
    out.push({
      slotKey,
      label: def.label,
      dataType: def.data_type || def.dataType || 'TEXT',
      selectOptions: parseSelectOptions(def.select_options_json ?? def.selectOptions),
      isRequired: Boolean(Number(def.is_required ?? def.isRequired ?? 0)),
      showInHeatmapFilter: Boolean(Number(def.show_in_heatmap_filter ?? def.showInHeatmapFilter ?? 0)),
      showInManagerWorkspace: mgrVisible,
      isSensitiveMasked: masked,
      includeInExport: Boolean(Number(def.include_in_export ?? def.includeInExport ?? 0)),
      value: masked && !revealAllowed ? maskSensitiveValue(rawVal) : rawVal,
      hasValue: rawVal !== null && rawVal !== undefined && String(rawVal) !== '',
      isMasked: masked && !revealAllowed,
    });
  }
  return out;
}
