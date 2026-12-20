// Pure RFC-4180 CSV parser, formula-injection sanitizer, and strict date parser.

export const DATE_FORMATS = ['YYYY-MM-DD', 'DD-MM-YYYY', 'MM/DD/YYYY'];

export function neutralizeCsvCell(value) {
  if (value === null || value === undefined) return '""';
  const str = String(value);
  const safe = typeof value !== 'number' && (/^[\s\u0000-\u001f]*[=+\-@\t\r]/.test(str)) ? `'${str}` : str;
  return `"${safe.replace(/"/g, '""')}"`;
}

export function buildCsv(headers, rows) {
  const lines = [headers.map(neutralizeCsvCell).join(',')];
  for (const row of rows) {
    lines.push(row.map(neutralizeCsvCell).join(','));
  }
  return lines.join('\r\n') + '\r\n';
}

export function parseCsv(text) {
  const clean = String(text || '').replace(/^\uFEFF/, '');
  const matrix = [];
  let row = [];
  let cell = '';
  let inQuotes = false;

  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    if (inQuotes) {
      if (ch === '"') {
        if (clean[i + 1] === '"') {
          cell += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
      continue;
    }
    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(cell);
      cell = '';
    } else if (ch === '\r') {
      if (clean[i + 1] === '\n') i++;
      row.push(cell);
      if (row.some(c => c.trim() !== '')) matrix.push(row);
      row = [];
      cell = '';
    } else if (ch === '\n') {
      row.push(cell);
      if (row.some(c => c.trim() !== '')) matrix.push(row);
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }
  row.push(cell);
  if (row.some(c => c.trim() !== '')) matrix.push(row);
  if (!matrix.length) return { headers: [], rows: [], records: [] };

  const headers = matrix[0].map(h => String(h || '').trim());
  const rows = matrix.slice(1);
  const records = rows.map((vals, idx) => {
    const obj = {};
    for (let c = 0; c < headers.length; c++) {
      if (headers[c]) obj[headers[c]] = String(vals[c] ?? '').trim();
    }
    return { rowNumber: idx + 2, raw: vals, data: obj };
  });
  return { headers, rows, records };
}

function validYmdParts(year, month, day) {
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) return null;
  if (year < 1900 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) return null;
  const dt = new Date(Date.UTC(year, month - 1, day));
  if (!Number.isFinite(dt.getTime())) return null;
  if (dt.getUTCFullYear() !== year || dt.getUTCMonth() + 1 !== month || dt.getUTCDate() !== day) return null;
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

export function parseDateWithFormat(rawValue, dateFormat = 'YYYY-MM-DD') {
  const raw = String(rawValue ?? '').trim();
  if (!raw) return null;
  const datePart = raw.includes('T') ? raw.slice(0, 10) : raw.split(/\s+/)[0];

  if (dateFormat === 'YYYY-MM-DD') {
    const m = datePart.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
    return m ? validYmdParts(Number(m[1]), Number(m[2]), Number(m[3])) : null;
  }
  if (dateFormat === 'DD-MM-YYYY') {
    const m = datePart.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/);
    return m ? validYmdParts(Number(m[3]), Number(m[2]), Number(m[1])) : null;
  }
  if (dateFormat === 'MM/DD/YYYY') {
    const m = datePart.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
    return m ? validYmdParts(Number(m[3]), Number(m[1]), Number(m[2])) : null;
  }
  return null;
}

export function parseTimestampWatermark(rawValue) {
  const raw = String(rawValue ?? '').trim();
  if (!raw) return null;
  const ms = Date.parse(raw);
  if (Number.isFinite(ms)) return new Date(ms).toISOString();
  const ymd = parseDateWithFormat(raw, 'YYYY-MM-DD') || parseDateWithFormat(raw, 'DD-MM-YYYY') || parseDateWithFormat(raw, 'MM/DD/YYYY');
  return ymd ? `${ymd}T00:00:00.000Z` : null;
}

export function splitDelimitedList(rawValue, delimiter = /[;|,]/) {
  const raw = String(rawValue ?? '').trim();
  if (!raw) return [];
  const seen = new Set();
  const out = [];
  for (const part of raw.split(delimiter)) {
    const cleaned = part.trim();
    if (!cleaned) continue;
    const key = cleaned.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      out.push(cleaned);
    }
  }
  return out;
}
