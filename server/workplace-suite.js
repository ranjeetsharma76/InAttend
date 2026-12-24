import {requestScopedDb} from './db-scoped-view.js';
import {approvalTeamPredicate} from './modules/attendance/approvalTeamScope.js';
import {financeApprovalPage} from './modules/attendance/financeApprovalPages.js';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { getEffectiveManagerEmployeeIds, isEmployeeInManagerSubtree } from './security-governance.js';
import { getWorkflowRule } from './enterprise-ops.js';
import { triggerTransactionalEvent } from './analytics-alerts.js';
import {validateBinaryDataUrl} from './upload-validation.js';

const CONFIDENTIAL_DOC_CATEGORIES = new Set([
  'PAN Card',
  'Aadhaar / National ID',
  'Passport',
  'Bank Proof',
  'Salary Revision Letter',
  'Offer Letter',
  'Appointment Letter',
]);

const fail = (message, status) => Object.assign(new Error(message), { status });
const text = (min, max) => z.string().trim().min(min).max(max);
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Date must be YYYY-MM-DD.');
const periodRe = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Period must be YYYY-MM.');
const calendarDay = isoDate.refine(value => {
  const day = new Date(value + 'T00:00:00Z');
  return Number.isFinite(+day) && day.toISOString().slice(0, 10) === value;
}, 'Choose a valid calendar date.');

async function requireManagerReview(q, company, record) {
  if (record.status !== 'Pending') return;
  const lines = await q('SELECT manager_employee_id FROM reporting_lines WHERE company_id=? AND employee_id=? AND manager_employee_id IS NOT NULL', [company, record.employee_id]);
  if (lines.length) throw fail('Manager review is required first.', 409);
}

const DOCX_MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const SAFE_DOC_MIME = new Set(['image/jpeg', 'image/jpg', 'image/png', 'image/webp', 'application/pdf', DOCX_MIME]);
const SAFE_DATA_URL_RE = /^data:(image\/(?:jpeg|jpg|png|webp)|application\/pdf|application\/vnd\.openxmlformats-officedocument\.wordprocessingml\.document);base64,[A-Za-z0-9+/]+=*$/;
const MAX_UPLOAD_CHARS = 3200000; // ~2.3 MB decoded

function hasValidMagicBytes(detectedMime, b64) {
  // Decode only the header bytes (first 32 base64 chars -> up to 24 raw bytes)
  const head = Buffer.from(b64.slice(0, 32), 'base64');
  if (head.length < 4) return false;
  if (detectedMime === 'application/pdf') {
    return head.subarray(0, 5).toString('ascii') === '%PDF-';
  }
  if (detectedMime === DOCX_MIME) {
    // OOXML (.docx) is a ZIP archive starting with PK\x03\x04
    return head[0] === 0x50 && head[1] === 0x4b && head[2] === 0x03 && head[3] === 0x04;
  }
  if (detectedMime === 'image/jpeg' || detectedMime === 'image/jpg') {
    return head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff;
  }
  if (detectedMime === 'image/png') {
    return (
      head.length >= 8 &&
      head[0] === 0x89 && head[1] === 0x50 && head[2] === 0x4e && head[3] === 0x47 &&
      head[4] === 0x0d && head[5] === 0x0a && head[6] === 0x1a && head[7] === 0x0a
    );
  }
  if (detectedMime === 'image/webp') {
    return (
      head.length >= 12 &&
      head.subarray(0, 4).toString('ascii') === 'RIFF' &&
      head.subarray(8, 12).toString('ascii') === 'WEBP'
    );
  }
  return false;
}

function validateAttachment({ data, name, mime }) {
  if (!data) return { fileData: null, fileName: null, mimeType: null };
  const raw = String(data).trim();
  if (raw.length > MAX_UPLOAD_CHARS) {
    throw fail('Attachment is too large (maximum 2.2 MB).', 400);
  }
  const m = raw.match(SAFE_DATA_URL_RE);
  if (!m) {
    throw fail('Only PDF, JPEG, PNG, WebP, or DOCX files are allowed.', 400);
  }
  const detectedMime = m[1].toLowerCase();
  const declaredMime = String(mime || detectedMime).toLowerCase();
  const normalizeMime = value => value === 'image/jpg' ? 'image/jpeg' : value;
  if (normalizeMime(declaredMime) !== normalizeMime(detectedMime)) throw fail('Attachment MIME type does not match the upload.', 400);
  if (!SAFE_DOC_MIME.has(detectedMime)) {
    throw fail('Unsupported attachment file type.', 400);
  }
  const commaIdx = raw.indexOf(',');
  const b64Payload = commaIdx >= 0 ? raw.slice(commaIdx + 1) : '';
  if (detectedMime !== DOCX_MIME) validateBinaryDataUrl(raw,[detectedMime],2200000);
  else if (Buffer.from(b64Payload,'base64').length > 2200000) throw fail('Attachment is too large.',400);
  if (!hasValidMagicBytes(detectedMime, b64Payload)) {
    throw fail('Attachment content does not match the declared file type.', 400);
  }
  const cleanName = String(name || 'attachment').replace(/[^a-zA-Z0-9._ -]/g, '_').slice(0, 180) || 'attachment';
  if (detectedMime === DOCX_MIME && !cleanName.toLowerCase().endsWith('.docx')) {
    throw fail('DOCX uploads must use a .docx file extension.', 400);
  }
  return { fileData: raw, fileName: cleanName, mimeType: mime && SAFE_DOC_MIME.has(mime.toLowerCase()) ? mime.toLowerCase() : detectedMime };
}

function round2(n) {
  return Math.round((Number(n) || 0) * 100) / 100;
}

export function registerWorkplaceSuite(app, { db, auth, can, wrap, audit }) {
  const linked = async (q, user) => {
    const rows = await q(
      'SELECT e.id, e.employee_number, e.display_name, e.email, e.status FROM employee_accounts a JOIN employees e ON e.id=a.employee_id AND e.company_id=a.company_id WHERE a.user_id=? AND a.company_id=? AND e.status=?',
      [user.id, user.company_id, 'Active']
    );
    if (!rows.length) throw fail('No active employee is linked to this account.', 403);
    return rows[0];
  };
  const linkedForOnboardingDocs = async (q, user) => {
    const rows = await q(
      "SELECT e.id, e.employee_number, e.display_name, e.email, e.status FROM employee_accounts a JOIN employees e ON e.id=a.employee_id AND e.company_id=a.company_id WHERE a.user_id=? AND a.company_id=? AND e.status IN ('Active','Preboarding')",
      [user.id, user.company_id]
    );
    if (!rows.length) throw fail('No active or preboarding employee is linked to this account.', 403);
    return rows[0];
  };
  const managerOnly = (req, res, next) => (req.user.roles.includes('manager') ? next() : res.status(403).json({ error: 'Manager access required.' }));

  // ==================== 1. HR ANNOUNCEMENTS & COMPANY NOTICEBOARD ====================
  app.get('/api/announcements', auth, wrap(async (req, res) => {
    const c = req.user.company_id;
    const includeArchived = req.query.all === '1' && req.user.permissions.some(p => ['people.write', 'org.write'].includes(p));
    const today = new Date().toISOString().slice(0, 10);
    let siteId = null;
    if (!includeArchived) {
      const empRows = await requestScopedDb(db,req.user).query(
        `SELECT a.site_id FROM employee_accounts ea
         JOIN employee_assignments a ON a.employee_id=ea.employee_id AND a.company_id=ea.company_id
         WHERE ea.user_id=? AND ea.company_id=? AND a.effective_from<=? AND (a.effective_to IS NULL OR a.effective_to>=?)
         ORDER BY a.effective_from DESC LIMIT 1`,
        [req.user.id, c, today, today]
      );
      siteId = empRows[0]?.site_id || null;
    }

    const whereStatus = includeArchived ? '' : " AND a.status='Active' AND (a.expires_at IS NULL OR a.expires_at>=?)";
    const whereSite = !includeArchived && siteId ? ' AND (a.site_id IS NULL OR a.site_id=?)' : !includeArchived ? ' AND a.site_id IS NULL' : '';
    const params = [c, ...(includeArchived ? [] : [today]), ...(!includeArchived && siteId ? [siteId] : [])];

    const rows = await requestScopedDb(db,req.user).query(
      `SELECT a.id, a.title, a.body, a.category, a.priority, a.site_id, s.name AS site_name, a.pinned, a.expires_at, a.status, a.created_at, u.display_name AS created_by_name
       FROM company_announcements a
       LEFT JOIN sites s ON s.id=a.site_id AND s.company_id=a.company_id
       LEFT JOIN users u ON u.id=a.created_by
       WHERE a.company_id=?${whereStatus}${whereSite}
       ORDER BY a.pinned DESC, a.created_at DESC LIMIT 100`,
      params
    );
    res.json(rows.map(r => ({ ...r, pinned: Boolean(Number(r.pinned)) })));
  }));

  app.post('/api/announcements', auth, can('people.write', 'org.write'), wrap(async (req, res) => {
    const d = z.object({
      title: text(2, 180),
      body: text(2, 4000),
      category: z.enum(['HR Update', 'Policy', 'Holiday', 'Payroll', 'Event', 'IT & Ops']).default('HR Update'),
      priority: z.enum(['Normal', 'Important', 'Urgent']).default('Normal'),
      siteId: z.string().uuid().optional().nullable().or(z.literal('').transform(() => null)),
      pinned: z.boolean().default(false),
      expiresAt: calendarDay.optional().nullable().or(z.literal('').transform(() => null)),
    }).parse(req.body);

    const id = randomUUID();
    const now = new Date().toISOString();
    await requestScopedDb(db,req.user).transaction(async q => {
      if (d.siteId) {
        const s = await q('SELECT id FROM sites WHERE id=? AND company_id=?', [d.siteId, req.user.company_id]);
        if (!s.length) throw fail('Site not found.', 404);
      }
      await q(
        `INSERT INTO company_announcements(id,company_id,title,body,category,priority,site_id,pinned,expires_at,status,created_by,created_at)
         VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`,
        [id, req.user.company_id, d.title, d.body, d.category, d.priority, d.siteId || null, d.pinned ? 1 : 0, d.expiresAt || null, 'Active', req.user.id, now]
      );
      await audit(q, req.user, 'announcement.created', id);
    });
    res.status(201).json({ id });
  }));

  app.patch('/api/announcements/:id', auth, can('people.write', 'org.write'), wrap(async (req, res) => {
    const id = z.string().uuid().parse(req.params.id);
    const d = z.object({
      pinned: z.boolean().optional(),
      status: z.enum(['Active', 'Archived']).optional(),
      title: text(2, 180).optional(),
      body: text(2, 4000).optional(),
    }).parse(req.body);

    await requestScopedDb(db,req.user).transaction(async q => {
      const rows = await q('SELECT * FROM company_announcements WHERE id=? AND company_id=?', [id, req.user.company_id]);
      if (!rows.length) throw fail('Announcement not found.', 404);
      const cur = rows[0];
      await q(
        'UPDATE company_announcements SET pinned=?, status=?, title=?, body=? WHERE id=? AND company_id=?',
        [
          d.pinned !== undefined ? (d.pinned ? 1 : 0) : Number(cur.pinned),
          d.status ?? cur.status,
          d.title ?? cur.title,
          d.body ?? cur.body,
          id,
          req.user.company_id,
        ]
      );
      await audit(q, req.user, 'announcement.updated', id);
    });
    res.status(204).end();
  }));

  app.delete('/api/announcements/:id', auth, can('people.write', 'org.write'), wrap(async (req, res) => {
    const id = z.string().uuid().parse(req.params.id);
    await requestScopedDb(db,req.user).transaction(async q => {
      const rows = await q('SELECT id FROM company_announcements WHERE id=? AND company_id=?', [id, req.user.company_id]);
      if (!rows.length) throw fail('Announcement not found.', 404);
      if (db.provider === 'mssql') await q('EXEC dbo.inattend_scoped_delete_company_announcement ?, ?', [id, req.user.company_id]);
      else await q('DELETE FROM company_announcements WHERE id=? AND company_id=?', [id, req.user.company_id]);
      await audit(q, req.user, 'announcement.deleted', id);
    });
    res.status(204).end();
  }));

  // ==================== 2. EMPLOYEE DOCUMENTS VAULT & HR LETTERS ====================
  const docCreateSchema = z.object({
    category: z.enum(['PAN Card', 'Aadhaar / National ID', 'Passport', 'Offer Letter', 'Appointment Letter', 'Profile Photo', 'Policy Acknowledgement', 'Salary Revision Letter', 'Education Certificate', 'Bank Proof', 'Relieving Letter', 'Other']),
    slotKey: z.enum(['identity_kyc', 'offer_letter', 'profile_photo', 'bank_statutory', 'policy_acks', 'custom']).optional().nullable(),
    title: text(2, 160),
    docNumber: z.string().trim().max(80).optional().nullable().or(z.literal('').transform(() => null)),
    fileName: z.string().trim().max(200).optional().nullable(),
    mimeType: z.string().trim().max(120).optional().nullable(),
    fileData: z.string().max(MAX_UPLOAD_CHARS).optional().nullable(),
  });

  const docBatchSchema = z.object({
    items: z.array(docCreateSchema).min(1).max(10),
  });

  async function loadPolicySummary(q, companyId, employeeId) {
    const policies = await q("SELECT id, version FROM company_policies WHERE company_id=? AND status='Active' AND mandatory=1", [companyId]);
    const acks = await q('SELECT policy_id, policy_version FROM policy_acknowledgements WHERE company_id=? AND employee_id=?', [companyId, employeeId]);
    const ackSet = new Set(acks.map(a => `${a.policy_id}|${a.policy_version}`));
    const signed = policies.filter(p => ackSet.has(`${p.id}|${p.version}`)).length;
    return { mandatoryTotal: policies.length, mandatorySigned: signed };
  }

  app.get('/api/self/documents', auth, wrap(async (req, res) => {
    const emp = await linkedForOnboardingDocs(requestScopedDb(db,req.user).query, req.user);
    const [rows, policySummary] = await Promise.all([
      requestScopedDb(db,req.user).query(
        `SELECT d.id, d.category, d.slot_key, d.title, d.doc_number, d.file_name, d.mime_type, CASE WHEN d.file_data IS NOT NULL THEN 1 ELSE 0 END AS has_file,
                d.status, d.review_note, d.reviewed_at, d.created_at, u.display_name AS reviewed_by_name
         FROM employee_documents d
         LEFT JOIN users u ON u.id=d.reviewed_by
         WHERE d.company_id=? AND d.employee_id=?
         ORDER BY d.created_at DESC`,
        [req.user.company_id, emp.id]
      ),
      loadPolicySummary(requestScopedDb(db,req.user).query, req.user.company_id, emp.id),
    ]);
    res.json({ employeeId: emp.id, employeeStatus: emp.status, policySummary, documents: rows.map(r => ({ ...r, hasFile: Boolean(Number(r.has_file)) })) });
  }));

  app.post('/api/self/documents', auth, wrap(async (req, res) => {
    const d = docCreateSchema.parse(req.body);
    const att = validateAttachment({ data: d.fileData, name: d.fileName, mime: d.mimeType });
    const id = randomUUID();
    const now = new Date().toISOString();
    await requestScopedDb(db,req.user).transaction(async q => {
      const emp = await linkedForOnboardingDocs(q, req.user);
      await q(
        `INSERT INTO employee_documents(id,company_id,employee_id,category,slot_key,title,doc_number,file_name,mime_type,file_data,status,uploaded_by,created_at)
         VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        [id, req.user.company_id, emp.id, d.category, d.slotKey || null, d.title, d.docNumber || null, att.fileName, att.mimeType, att.fileData, 'Pending', req.user.id, now]
      );
      await audit(q, req.user, 'document.uploaded', id);
    });
    res.status(201).json({ id });
  }));

  app.post('/api/self/documents/batch', auth, wrap(async (req, res) => {
    const d = docBatchSchema.parse(req.body);
    const validated = d.items.map(item => ({
      ...item,
      att: validateAttachment({ data: item.fileData, name: item.fileName, mime: item.mimeType }),
    }));
    const ids = [];
    const now = new Date().toISOString();
    await requestScopedDb(db,req.user).transaction(async q => {
      const emp = await linkedForOnboardingDocs(q, req.user);
      for (const item of validated) {
        const id = randomUUID();
        await q(
          `INSERT INTO employee_documents(id,company_id,employee_id,category,slot_key,title,doc_number,file_name,mime_type,file_data,status,uploaded_by,created_at)
           VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`,
          [id, req.user.company_id, emp.id, item.category, item.slotKey || null, item.title, item.docNumber || null, item.att.fileName, item.att.mimeType, item.att.fileData, 'Pending', req.user.id, now]
        );
        await audit(q, req.user, 'document.uploaded', id);
        ids.push(id);
      }
    });
    res.status(201).json({ count: ids.length, ids });
  }));

  app.get('/api/employees/:id/documents', auth, wrap(async (req, res) => {
    const employeeId = z.string().uuid().parse(req.params.id);
    const hasPeopleRead = req.user.permissions.includes('people.read');
    if (!hasPeopleRead && !(await isEmployeeInManagerSubtree(requestScopedDb(db,req.user).query, req.user, employeeId))) {
      throw fail('Not permitted.', 403);
    }
    const nonConfidentialOnly = !hasPeopleRead || req.query.scope === 'manager';
    const includeMeta = req.query.includeMeta === '1';
    const [rows, policySummary] = await Promise.all([
      requestScopedDb(db,req.user).query(
        `SELECT d.id, d.category, d.slot_key, d.title, d.doc_number, d.file_name, d.mime_type, CASE WHEN d.file_data IS NOT NULL THEN 1 ELSE 0 END AS has_file,
                d.status, d.review_note, d.reviewed_at, d.created_at, u.display_name AS reviewed_by_name
         FROM employee_documents d
         LEFT JOIN users u ON u.id=d.reviewed_by
         WHERE d.company_id=? AND d.employee_id=?
         ORDER BY d.created_at DESC`,
        [req.user.company_id, employeeId]
      ),
      includeMeta ? loadPolicySummary(requestScopedDb(db,req.user).query, req.user.company_id, employeeId) : Promise.resolve(null),
    ]);
    const filtered = nonConfidentialOnly
      ? rows.filter(r => !CONFIDENTIAL_DOC_CATEGORIES.has(r.category)).map(r => ({ ...r, doc_number: null }))
      : rows;
    const mapped = filtered.map(r => ({ ...r, hasFile: Boolean(Number(r.has_file)) }));
    if (includeMeta) return res.json({ employeeId, policySummary, documents: mapped });
    res.json(mapped);
  }));

  app.post('/api/employees/:id/documents', auth, can('people.write'), wrap(async (req, res) => {
    const employeeId = z.string().uuid().parse(req.params.id);
    const d = docCreateSchema.parse(req.body);
    const att = validateAttachment({ data: d.fileData, name: d.fileName, mime: d.mimeType });
    const id = randomUUID();
    const now = new Date().toISOString();
    await requestScopedDb(db,req.user).transaction(async q => {
      const emps = await q('SELECT id FROM employees WHERE id=? AND company_id=?', [employeeId, req.user.company_id]);
      if (!emps.length) throw fail('Employee not found.', 404);
      await q(
        `INSERT INTO employee_documents(id,company_id,employee_id,category,slot_key,title,doc_number,file_name,mime_type,file_data,status,uploaded_by,reviewed_by,reviewed_at,created_at)
         VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        [id, req.user.company_id, employeeId, d.category, d.slotKey || null, d.title, d.docNumber || null, att.fileName, att.mimeType, att.fileData, 'Verified', req.user.id, req.user.id, now, now]
      );
      await audit(q, req.user, 'document.hr_uploaded', id);
    });
    res.status(201).json({ id });
  }));

  app.post('/api/employees/:id/documents/batch', auth, can('people.write'), wrap(async (req, res) => {
    const employeeId = z.string().uuid().parse(req.params.id);
    const d = docBatchSchema.parse(req.body);
    const validated = d.items.map(item => ({
      ...item,
      att: validateAttachment({ data: item.fileData, name: item.fileName, mime: item.mimeType }),
    }));
    const ids = [];
    const now = new Date().toISOString();
    await requestScopedDb(db,req.user).transaction(async q => {
      const emps = await q('SELECT id FROM employees WHERE id=? AND company_id=?', [employeeId, req.user.company_id]);
      if (!emps.length) throw fail('Employee not found.', 404);
      for (const item of validated) {
        const id = randomUUID();
        await q(
          `INSERT INTO employee_documents(id,company_id,employee_id,category,slot_key,title,doc_number,file_name,mime_type,file_data,status,uploaded_by,reviewed_by,reviewed_at,created_at)
           VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
          [id, req.user.company_id, employeeId, item.category, item.slotKey || null, item.title, item.docNumber || null, item.att.fileName, item.att.mimeType, item.att.fileData, 'Verified', req.user.id, req.user.id, now, now]
        );
        await audit(q, req.user, 'document.hr_uploaded', id);
        ids.push(id);
      }
    });
    res.status(201).json({ count: ids.length, ids });
  }));

  app.post('/api/documents/:id/verify', auth, can('people.write'), wrap(async (req, res) => {
    const id = z.string().uuid().parse(req.params.id);
    const d = z.object({ status: z.enum(['Verified', 'Rejected']), reviewNote: z.string().trim().max(300).optional() }).parse(req.body);
    await requestScopedDb(db,req.user).transaction(async q => {
      const rows = await q('SELECT id FROM employee_documents WHERE id=? AND company_id=?', [id, req.user.company_id]);
      if (!rows.length) throw fail('Document not found.', 404);
      await q(
        'UPDATE employee_documents SET status=?, review_note=?, reviewed_by=?, reviewed_at=? WHERE id=? AND company_id=?',
        [d.status, d.reviewNote || null, req.user.id, new Date().toISOString(), id, req.user.company_id]
      );
      await audit(q, req.user, `document.${d.status.toLowerCase()}`, id);
    });
    res.status(204).end();
  }));

  app.get('/api/documents/:id/download', auth, wrap(async (req, res) => {
    const id = z.string().uuid().parse(req.params.id);
    const rows = await requestScopedDb(db,req.user).query(
      'SELECT id, employee_id, category, file_name, mime_type, file_data FROM employee_documents WHERE id=? AND company_id=?',
      [id, req.user.company_id]
    );
    if (!rows.length) throw fail('Document not found.', 404);
    const doc = rows[0];
    const hasHrRead = req.user.permissions.includes('people.read');
    if (!hasHrRead) {
      const isMgr = !CONFIDENTIAL_DOC_CATEGORIES.has(doc.category) && await isEmployeeInManagerSubtree(requestScopedDb(db,req.user).query, req.user, doc.employee_id);
      if (!isMgr) {
        const emp = await linkedForOnboardingDocs(requestScopedDb(db,req.user).query, req.user);
        if (emp.id !== doc.employee_id) throw fail('Access denied to this document.', 403);
      }
    }
    if (!doc.file_data) throw fail('No file attachment is stored for this record.', 404);
    res.json({ fileName: doc.file_name || 'document', mimeType: doc.mime_type || 'application/octet-stream', fileData: doc.file_data });
  }));

  app.get('/api/documents/letter/:employeeId', auth, wrap(async (req, res) => {
    const employeeId = z.string().uuid().parse(req.params.employeeId);
    const type = z.enum(['offer', 'appraisal', 'experience', 'noc']).parse(req.query.type || 'offer');
    const c = req.user.company_id;
    const hasHrRead = req.user.permissions.includes('people.read');
    if (!hasHrRead) {
      const emp = await linked(requestScopedDb(db,req.user).query, req.user);
      if (emp.id !== employeeId) throw fail('Access denied.', 403);
    }

    const today = new Date().toISOString().slice(0, 10);
    const [companies, emps, assignRows, empSpans, salaries] = await Promise.all([
      requestScopedDb(db,req.user).query('SELECT name, legal_code, registration_number, address, contact_email, contact_phone, currency FROM companies WHERE id=?', [c]),
      requestScopedDb(db,req.user).query('SELECT id, employee_number, display_name, email, phone, status FROM employees WHERE id=? AND company_id=?', [employeeId, c]),
      requestScopedDb(db,req.user).query(
        `SELECT s.name AS site_name, s.city, dp.name AS department_name, dg.name AS designation_name
         FROM employee_assignments a
         LEFT JOIN sites s ON s.id=a.site_id AND s.company_id=a.company_id
         LEFT JOIN org_masters dp ON dp.id=a.department_id AND dp.company_id=a.company_id
         LEFT JOIN org_masters dg ON dg.id=a.designation_id AND dg.company_id=a.company_id
         WHERE a.company_id=? AND a.employee_id=? AND a.effective_from<=? AND (a.effective_to IS NULL OR a.effective_to>=?)
         ORDER BY a.effective_from DESC LIMIT 1`,
        [c, employeeId, today, today]
      ),
      requestScopedDb(db,req.user).query('SELECT start_date, end_date, end_reason FROM employments WHERE company_id=? AND employee_id=? ORDER BY start_date DESC LIMIT 1', [c, employeeId]),
      requestScopedDb(db,req.user).query("SELECT effective_from, annual_ctc, monthly_gross, currency, components_json FROM employee_salary_structures WHERE company_id=? AND employee_id=? AND status='Active' ORDER BY effective_from DESC LIMIT 1", [c, employeeId]),
    ]);
    if (!emps.length) throw fail('Employee not found.', 404);
    const comp = companies[0] || {};
    const emp = emps[0];
    const asg = assignRows[0] || {};
    const span = empSpans[0] || {};
    const sal = salaries[0] || null;
    let components = [];
    if (sal?.components_json) {
      try { components = JSON.parse(sal.components_json); } catch { components = []; }
    }

    res.json({
      type,
      issuedOn: today,
      referenceNo: `${comp.legal_code || 'HR'}/${type.toUpperCase()}/${today.slice(0, 4)}/${emp.employee_number}`,
      company: {
        name: comp.name || 'Organization',
        address: comp.address || '',
        contactEmail: comp.contact_email || '',
        contactPhone: comp.contact_phone || '',
        registrationNumber: comp.registration_number || '',
        currency: comp.currency || 'INR',
      },
      employee: {
        id: emp.id,
        employeeNumber: emp.employee_number,
        displayName: emp.display_name,
        email: emp.email,
        phone: emp.phone || '',
        status: emp.status,
        siteName: asg.site_name || 'Main Office',
        city: asg.city || '',
        departmentName: asg.department_name || 'Operations',
        designationName: asg.designation_name || 'Associate',
        hireDate: span.start_date || today,
        endDate: span.end_date || null,
      },
      compensation: sal ? {
        effectiveFrom: sal.effective_from,
        annualCtc: Number(sal.annual_ctc || 0),
        monthlyGross: Number(sal.monthly_gross || 0),
        currency: sal.currency || comp.currency || 'INR',
        components,
      } : null,
    });
  }));

  // ==================== 3. EXPENSES & TRAVEL REIMBURSEMENTS ====================
  const EXPENSE_CATEGORIES = ['Travel', 'Meals & Client', 'Lodging', 'Internet & Telecom', 'Office Supplies', 'Training', 'Medical', 'Other'];
  const expenseSchema = z.object({
    title: z.string().trim().max(160).optional().nullable(),
    claimDate: calendarDay,
    category: z.enum(EXPENSE_CATEGORIES),
    merchant: text(2, 140),
    amount: z.coerce.number().positive().max(10000000),
    description: text(2, 500),
    payoutMode: z.enum(['payroll', 'off_cycle']).default('payroll'),
    receiptName: z.string().trim().max(200).optional().nullable(),
    receiptMime: z.string().trim().max(80).optional().nullable(),
    receiptData: z.string().max(MAX_UPLOAD_CHARS).optional().nullable(),
  });

  const expenseItemSchema = z.object({
    itemDate: calendarDay,
    category: z.enum(EXPENSE_CATEGORIES),
    merchant: text(2, 140),
    amount: z.coerce.number().positive().max(10000000),
    description: text(2, 400),
    receiptName: z.string().trim().max(200).optional().nullable(),
    receiptMime: z.string().trim().max(80).optional().nullable(),
    receiptData: z.string().max(MAX_UPLOAD_CHARS).optional().nullable(),
  });

  const multiExpenseSchema = z.object({
    title: z.string().trim().max(160).optional().nullable(),
    claimDate: calendarDay.optional(),
    description: z.string().trim().max(500).optional().nullable(),
    payoutMode: z.enum(['payroll', 'off_cycle']).default('payroll'),
    receiptName: z.string().trim().max(200).optional().nullable(),
    receiptMime: z.string().trim().max(80).optional().nullable(),
    receiptData: z.string().max(MAX_UPLOAD_CHARS).optional().nullable(),
    items: z.array(expenseItemSchema).min(1).max(20),
  });

  async function enrichExpenseClaims(q, companyId, rows) {
    if (!rows.length) return [];
    const ids = rows.map(r => r.id);
    const marks = ids.map(() => '?').join(',');
    const itemRows = await q(
      `SELECT id, claim_id, item_date, category, merchant, amount, description, receipt_name, receipt_mime,
              CASE WHEN receipt_data IS NOT NULL THEN 1 ELSE 0 END AS has_receipt, sort_order
       FROM expense_claim_items
       WHERE company_id=? AND claim_id IN (${marks})
       ORDER BY sort_order ASC, item_date ASC`,
      [companyId, ...ids]
    );
    const byClaim = new Map();
    for (const it of itemRows) {
      if (!byClaim.has(it.claim_id)) byClaim.set(it.claim_id, []);
      byClaim.get(it.claim_id).push({
        id: it.id,
        item_date: it.item_date,
        category: it.category,
        merchant: it.merchant,
        amount: Number(it.amount),
        description: it.description,
        receipt_name: it.receipt_name,
        hasReceipt: Boolean(Number(it.has_receipt)),
      });
    }
    return rows.map(r => {
      const items = byClaim.get(r.id) || [];
      return {
        ...r,
        amount: Number(r.amount),
        hasReceipt: Boolean(Number(r.has_receipt)),
        itemCount: items.length || 1,
        items,
      };
    });
  }

  async function assertExpenseReadAccess(user, employeeId) {
    const isAdmin = user.permissions.some(p => ['payroll.read', 'payroll.prepare', 'people.read'].includes(p));
    if (isAdmin) return;
    const emp = await linked(requestScopedDb(db,user).query, user);
    if (emp.id === employeeId) return;
    const mgrIds = await getEffectiveManagerEmployeeIds(requestScopedDb(db,user).query, user.company_id, emp.id);
    const rep = await requestScopedDb(db,user).query(
      `SELECT employee_id FROM reporting_lines WHERE company_id=? AND employee_id=? AND manager_employee_id IN (${mgrIds.map(() => '?').join(',')})`,
      [user.company_id, employeeId, ...mgrIds]
    );
    if (!rep.length) throw fail('Access denied.', 403);
  }

  app.get('/api/self/expenses/paged',auth,wrap(async(req,res)=>{
    const emp=await linked(requestScopedDb(db,req.user).query,req.user),c=req.user.company_id;
    const result=await financeApprovalPage(requestScopedDb(db,req.user).query,req.query,c,'x.employee_id=?','expenses',[emp.id]);result.items=await enrichExpenseClaims(requestScopedDb(db,req.user).query,c,result.items);res.json(result);
  }));
  app.get('/api/self/expenses', auth, wrap(async (req, res) => {
    const emp = await linked(requestScopedDb(db,req.user).query, req.user);
    const rows = await requestScopedDb(db,req.user).query(
      `SELECT id, title, claim_date, category, merchant, amount, currency, description, receipt_name, receipt_mime,
              CASE WHEN receipt_data IS NOT NULL THEN 1 ELSE 0 END AS has_receipt,
              status, approval_stage, requires_l2, l1_approved_at, escalated_at, manager_note, finance_note, reviewed_at, paid_in_run_id,
              COALESCE(payout_mode,'payroll') AS payout_mode, payout_reference, disallowed_reason, created_at
       FROM expense_claims WHERE company_id=? AND employee_id=? ORDER BY created_at DESC LIMIT 200`,
      [req.user.company_id, emp.id]
    );
    res.json(await enrichExpenseClaims(requestScopedDb(db,req.user).query, req.user.company_id, rows));
  }));

  app.post('/api/self/expenses', auth, wrap(async (req, res) => {
    const isMulti = Array.isArray(req.body?.items);
    let claimTitle = null;
    let claimDate = '';
    let claimCategory = '';
    let claimMerchant = '';
    let claimDescription = '';
    let payoutMode = 'payroll';
    let headerAtt = { fileName: null, mimeType: null, fileData: null };
    let lineItems = [];

    if (isMulti) {
      const d = multiExpenseSchema.parse(req.body);
      payoutMode = d.payoutMode || 'payroll';
      headerAtt = validateAttachment({ data: d.receiptData, name: d.receiptName, mime: d.receiptMime });
      lineItems = d.items.map(it => ({
        itemDate: it.itemDate,
        category: it.category,
        merchant: it.merchant,
        amount: round2(it.amount),
        description: it.description,
        att: validateAttachment({ data: it.receiptData, name: it.receiptName, mime: it.receiptMime }),
      }));
      const uniqueCats = [...new Set(lineItems.map(i => i.category))];
      claimTitle = d.title?.trim() || (lineItems.length === 1 ? lineItems[0].merchant : `${lineItems[0].merchant} (+${lineItems.length - 1} items)`);
      claimDate = d.claimDate || lineItems.map(i => i.itemDate).sort()[0];
      claimCategory = uniqueCats.length === 1 ? uniqueCats[0] : 'Multiple';
      claimMerchant = lineItems.length === 1 ? lineItems[0].merchant : `${lineItems[0].merchant} +${lineItems.length - 1} more`;
      claimDescription = d.description?.trim() || lineItems.map(i => `${i.category}: ${i.merchant}`).join('; ').slice(0, 500);
    } else {
      const d = expenseSchema.parse(req.body);
      payoutMode = d.payoutMode || 'payroll';
      headerAtt = validateAttachment({ data: d.receiptData, name: d.receiptName, mime: d.receiptMime });
      claimTitle = d.title?.trim() || d.merchant;
      claimDate = d.claimDate;
      claimCategory = d.category;
      claimMerchant = d.merchant;
      claimDescription = d.description;
      lineItems = [{
        itemDate: d.claimDate,
        category: d.category,
        merchant: d.merchant,
        amount: round2(d.amount),
        description: d.description.slice(0, 400),
        att: { fileName: null, mimeType: null, fileData: null },
      }];
    }

    if (lineItems.some(item => item.amount <= 0)) throw fail('Each item must be at least 0.01.', 400);
    const totalAmount = round2(lineItems.reduce((sum, it) => sum + it.amount, 0));
    if (totalAmount <= 0 || totalAmount > 10000000) throw fail('Expense claim total must be between 0.01 and 10,000,000.', 400);

    const id = randomUUID();
    const now = new Date().toISOString();
    let requiresL2 = 0;
    await requestScopedDb(db,req.user).transaction(async q => {
      const emp = await linked(q, req.user);
      const comp = await q('SELECT currency FROM companies WHERE id=?', [req.user.company_id]);
      const rule = await getWorkflowRule(q, req.user.company_id, 'expense');
      requiresL2 = rule.enabled && totalAmount >= Number(rule.threshold_value ?? 10000) ? 1 : 0;
      await q(
        `INSERT INTO expense_claims(id,company_id,employee_id,title,claim_date,category,merchant,amount,currency,description,receipt_name,receipt_mime,receipt_data,status,approval_stage,requires_l2,payout_mode,created_at)
         VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        [id, req.user.company_id, emp.id, claimTitle, claimDate, claimCategory, claimMerchant, totalAmount, comp[0]?.currency || 'INR', claimDescription, headerAtt.fileName, headerAtt.mimeType, headerAtt.fileData, 'Pending', 'Manager', requiresL2, payoutMode, now]
      );
      for (let idx = 0; idx < lineItems.length; idx++) {
        const it = lineItems[idx];
        await q(
          `INSERT INTO expense_claim_items(id,company_id,claim_id,item_date,category,merchant,amount,description,receipt_name,receipt_mime,receipt_data,sort_order)
           VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`,
          [randomUUID(), req.user.company_id, id, it.itemDate, it.category, it.merchant, it.amount, it.description, it.att.fileName, it.att.mimeType, it.att.fileData, idx]
        );
      }
      await audit(q, req.user, 'expense.submitted', id);
    });
    res.status(201).json({ id, amount: totalAmount, itemCount: lineItems.length, payoutMode, requiresL2: Boolean(requiresL2) });
  }));

  app.get('/api/team/expenses/paged', auth, managerOnly, wrap(async (req,res)=>{
    const mgr=await linked(requestScopedDb(db,req.user).query,req.user),c=req.user.company_id,scope=await approvalTeamPredicate(requestScopedDb(db,req.user).query,c,mgr.id,'x.employee_id','x.company_id');
    const result=await financeApprovalPage(requestScopedDb(db,req.user).query,req.query,c,scope,'expenses');result.items=await enrichExpenseClaims(requestScopedDb(db,req.user).query,c,result.items);res.json(result);
  }));
  app.get('/api/team/expenses', auth, managerOnly, wrap(async (req, res) => {
    const mgr = await linked(requestScopedDb(db,req.user).query, req.user);
    const scope=await approvalTeamPredicate(requestScopedDb(db,req.user).query,req.user.company_id,mgr.id,'x.employee_id','x.company_id');
    const rows = await requestScopedDb(db,req.user).query(
      `SELECT x.id, x.employee_id, e.employee_number, e.display_name, x.title, x.claim_date, x.category, x.merchant, x.amount, x.currency,
              x.description, x.receipt_name, CASE WHEN x.receipt_data IS NOT NULL THEN 1 ELSE 0 END AS has_receipt,
              x.status, x.approval_stage, x.requires_l2, x.l1_approved_at, x.escalated_at, x.manager_note, x.finance_note, x.reviewed_at, x.paid_in_run_id,
              COALESCE(x.payout_mode,'payroll') AS payout_mode, x.payout_reference, x.disallowed_reason, x.created_at
       FROM expense_claims x
       JOIN reporting_lines l ON l.employee_id=x.employee_id AND l.company_id=x.company_id
       JOIN employees e ON e.id=x.employee_id AND e.company_id=x.company_id
       WHERE ${scope} AND x.company_id=?
       ORDER BY x.created_at DESC LIMIT 200`,
      [req.user.company_id]
    );
    res.json(await enrichExpenseClaims(requestScopedDb(db,req.user).query, req.user.company_id, rows));
  }));

  app.post('/api/team/expenses/:id/decision', auth, managerOnly, wrap(async (req, res) => {
    const id = z.string().uuid().parse(req.params.id);
    const d = z.object({ decision: z.enum(['Approved', 'Returned', 'Rejected']), note: text(1, 300) }).parse(req.body);
    let notifyMeta = null;
    await requestScopedDb(db,req.user).transaction(async q => {
      await q('UPDATE companies SET name=name WHERE id=?', [req.user.company_id]);
      const mgr = await linked(q, req.user);
      const scope=await approvalTeamPredicate(q,req.user.company_id,mgr.id,'e.id','e.company_id');
      const rows = await q(
        'SELECT x.employee_id, x.status, x.requires_l2, x.amount, x.currency, x.merchant, COALESCE(x.payout_mode,\'payroll\') AS payout_mode, e.display_name, e.email FROM expense_claims x JOIN employees e ON e.id=x.employee_id AND e.company_id=x.company_id WHERE x.id=? AND x.company_id=?',
        [id, req.user.company_id]
      );
      if (!rows.length) throw fail('Expense claim not found.', 404);
      const claim = rows[0];
      if (claim.employee_id === mgr.id) throw fail('You cannot approve your own expense claim.', 403);
      if (claim.status !== 'Pending') throw fail('This expense claim has already been decided.', 409);
      const rep = await q(`SELECT e.id FROM employees e WHERE e.company_id=? AND e.id=? AND ${scope}`, [req.user.company_id, claim.employee_id]);
      if (!rep.length) throw fail('Employee is not in your reporting team.', 403);
      const now = new Date().toISOString();
      // Independent Manager -> Finance chain: Manager approval routes to Finance (L1 Approved) when L2/Finance review is required or off-cycle payout requested.
      if (d.decision === 'Approved' && (Number(claim.requires_l2) === 1 || claim.payout_mode === 'off_cycle')) {
        await q(
          "UPDATE expense_claims SET status='L1 Approved', approval_stage='Finance', l1_approved_by=?, l1_approved_at=?, manager_note=? WHERE id=? AND company_id=?",
          [req.user.id, now, d.note, id, req.user.company_id]
        );
        await audit(q, req.user, 'expense.manager_approved', id);
      } else {
        const disallow = d.decision === 'Rejected' || d.decision === 'Returned' ? d.note : null;
        await q(
          "UPDATE expense_claims SET status=?, approval_stage='Completed', manager_note=?, disallowed_reason=?, reviewed_by=?, reviewed_at=? WHERE id=? AND company_id=?",
          [d.decision, d.note, disallow, req.user.id, now, id, req.user.company_id]
        );
        await audit(q, req.user, `expense.${d.decision.toLowerCase()}`, id);
        notifyMeta = { name: claim.display_name, email: claim.email, amount: claim.amount, currency: claim.currency, merchant: claim.merchant, decision: d.decision };
      }
    });
    if (notifyMeta) {
      triggerTransactionalEvent(requestScopedDb(db,req.user), req.user.company_id, 'expense_decision', {
        tenantId: req.user.tenant_id || req.user.home_company_id || req.user.company_id,
        subject: `Expense ${notifyMeta.decision}: ${notifyMeta.currency} ${notifyMeta.amount} (${notifyMeta.merchant})`,
        summary: `${notifyMeta.name}'s expense claim for ${notifyMeta.currency} ${notifyMeta.amount} was ${notifyMeta.decision.toLowerCase()}. Note: ${d.note}`,
        recipientEmail: notifyMeta.email || undefined,
        payload: { claimId: id, decision: notifyMeta.decision, amount: notifyMeta.amount },
      }).catch(() => {});
    }
    res.status(204).end();
  }));

  app.get('/api/expenses/paged',auth,can('payroll.read','payroll.prepare','people.read'),wrap(async(req,res)=>{
    const c=req.user.company_id,result=await financeApprovalPage(requestScopedDb(db,req.user).query,req.query,c,'1=1','expenses');result.items=await enrichExpenseClaims(requestScopedDb(db,req.user).query,c,result.items);res.json(result);
  }));
  app.get('/api/expenses', auth, can('payroll.read', 'payroll.prepare', 'people.read'), wrap(async (req, res) => {
    const rows = await requestScopedDb(db,req.user).query(
      `SELECT x.id, x.employee_id, e.employee_number, e.display_name, x.title, x.claim_date, x.category, x.merchant, x.amount, x.currency,
              x.description, x.receipt_name, CASE WHEN x.receipt_data IS NOT NULL THEN 1 ELSE 0 END AS has_receipt,
              x.status, x.approval_stage, x.requires_l2, x.l1_approved_at, x.escalated_at, x.manager_note, x.finance_note, x.reviewed_at, x.paid_in_run_id,
              COALESCE(x.payout_mode,'payroll') AS payout_mode, x.payout_reference, x.disallowed_reason, x.created_at
       FROM expense_claims x
       JOIN employees e ON e.id=x.employee_id AND e.company_id=x.company_id
       WHERE x.company_id=?
       ORDER BY x.created_at DESC LIMIT 300`,
      [req.user.company_id]
    );
    res.json(await enrichExpenseClaims(requestScopedDb(db,req.user).query, req.user.company_id, rows));
  }));

  app.post('/api/expenses/:id/decision', auth, can('payroll.prepare', 'payroll.close', 'people.write'), wrap(async (req, res) => {
    const id = z.string().uuid().parse(req.params.id);
    const d = z.object({
      decision: z.enum(['Approved', 'Returned', 'Rejected', 'Paid']),
      note: text(1, 300),
      payoutMode: z.enum(['payroll', 'off_cycle']).optional(),
      payoutReference: z.string().trim().max(120).optional().nullable(),
    }).parse(req.body);
    let notifyMeta = null;
    await requestScopedDb(db,req.user).transaction(async q => {
      await q('UPDATE companies SET name=name WHERE id=?', [req.user.company_id]);
      const rows = await q(
        "SELECT x.employee_id, x.status, x.paid_in_run_id, x.amount, x.currency, x.merchant, COALESCE(x.payout_mode,'payroll') AS payout_mode, e.display_name, e.email FROM expense_claims x JOIN employees e ON e.id=x.employee_id AND e.company_id=x.company_id WHERE x.id=? AND x.company_id=?",
        [id, req.user.company_id]
      );
      if (!rows.length) throw fail('Expense claim not found.', 404);
      const claim = rows[0];
      const own = await q('SELECT employee_id FROM employee_accounts WHERE user_id=? AND company_id=?', [req.user.id, req.user.company_id]);
      if (own.length && own[0].employee_id === claim.employee_id) throw fail('A different approver must decide your own expense claim.', 403);
      if (claim.paid_in_run_id || !['Pending','L1 Approved','Approved'].includes(claim.status)) {
        throw fail('This expense claim is already settled, rejected or returned.', 409);
      }
      await requireManagerReview(q, req.user.company_id, claim);
      if (claim.status === 'Approved' && d.decision === 'Approved') throw fail('Claim already approved.', 409);
      if (d.decision === 'Paid' && !d.payoutReference) throw fail('Enter the off-cycle payment reference.', 400);
      const nextPayoutMode = d.decision === 'Paid' ? 'off_cycle' : (d.payoutMode || claim.payout_mode || 'payroll');
      const disallow = d.decision === 'Rejected' || d.decision === 'Returned' ? d.note : null;
      await q(
        "UPDATE expense_claims SET status=?, approval_stage='Completed', payout_mode=?, payout_reference=?, disallowed_reason=?, finance_note=?, reviewed_by=?, reviewed_at=? WHERE id=? AND company_id=?",
        [d.decision, nextPayoutMode, d.payoutReference || null, disallow, d.note, req.user.id, new Date().toISOString(), id, req.user.company_id]
      );
      await audit(q, req.user, `expense.finance_${d.decision.toLowerCase()}`, id);
      notifyMeta = { name: claim.display_name, email: claim.email, amount: claim.amount, currency: claim.currency, merchant: claim.merchant, decision: d.decision };
    });
    if (notifyMeta) {
      triggerTransactionalEvent(requestScopedDb(db,req.user), req.user.company_id, 'expense_decision', {
        tenantId: req.user.tenant_id || req.user.home_company_id || req.user.company_id,
        subject: `Expense ${notifyMeta.decision}: ${notifyMeta.currency} ${notifyMeta.amount} (${notifyMeta.merchant})`,
        summary: `${notifyMeta.name}'s expense claim for ${notifyMeta.currency} ${notifyMeta.amount} was marked ${notifyMeta.decision}. Finance/HR note: ${d.note}`,
        recipientEmail: notifyMeta.email || undefined,
        payload: { claimId: id, decision: notifyMeta.decision, amount: notifyMeta.amount },
      }).catch(() => {});
    }
    res.status(204).end();
  }));

  app.get('/api/expenses/:id/receipt', auth, wrap(async (req, res) => {
    const id = z.string().uuid().parse(req.params.id);
    const rows = await requestScopedDb(db,req.user).query('SELECT employee_id, receipt_name, receipt_mime, receipt_data FROM expense_claims WHERE id=? AND company_id=?', [id, req.user.company_id]);
    if (!rows.length) throw fail('Expense claim not found.', 404);
    const rec = rows[0];
    await assertExpenseReadAccess(req.user, rec.employee_id);
    if (!rec.receipt_data) throw fail('No receipt attached.', 404);
    res.json({ fileName: rec.receipt_name || 'receipt', mimeType: rec.receipt_mime || 'application/octet-stream', fileData: rec.receipt_data });
  }));

  app.get('/api/expenses/:id/items/:itemId/receipt', auth, wrap(async (req, res) => {
    const id = z.string().uuid().parse(req.params.id);
    const itemId = z.string().uuid().parse(req.params.itemId);
    const rows = await requestScopedDb(db,req.user).query(
      `SELECT c.employee_id, i.receipt_name, i.receipt_mime, i.receipt_data
       FROM expense_claim_items i
       JOIN expense_claims c ON c.id=i.claim_id AND c.company_id=i.company_id
       WHERE i.id=? AND i.claim_id=? AND i.company_id=?`,
      [itemId, id, req.user.company_id]
    );
    if (!rows.length) throw fail('Expense item receipt not found.', 404);
    const rec = rows[0];
    await assertExpenseReadAccess(req.user, rec.employee_id);
    if (!rec.receipt_data) throw fail('No receipt attached to this expense item.', 404);
    res.json({ fileName: rec.receipt_name || 'receipt', mimeType: rec.receipt_mime || 'application/octet-stream', fileData: rec.receipt_data });
  }));

  // ==================== 4. SALARY ADVANCES & EMPLOYEE LOANS ====================
  const loanCreateSchema = z.object({
    loanType: z.enum(['Salary Advance', 'Personal Loan', 'Emergency Loan', 'Relocation Advance']).default('Salary Advance'),
    principalAmount: z.coerce.number().positive().max(10000000),
    totalInstallments: z.coerce.number().int().min(1).max(60),
    startPeriod: periodRe,
    reason: text(3, 400),
  });

  async function enrichLoansWithEligibility(q, companyId, rows) {
    if (!rows.length) return [];
    const empIds = [...new Set(rows.map(r => r.employee_id))];
    const marks = empIds.map(() => '?').join(',');
    const structs = await q(`SELECT employee_id, monthly_gross FROM employee_salary_structures WHERE company_id=? AND status='Active' AND employee_id IN (${marks})`, [companyId, ...empIds]);
    const activeCounts = await q(`SELECT employee_id, COUNT(*) AS cnt, COALESCE(SUM(remaining_balance),0) AS rem FROM employee_loans WHERE company_id=? AND status IN ('Active','Paused') AND employee_id IN (${marks}) GROUP BY employee_id`, [companyId, ...empIds]);
    const grossMap = new Map(structs.map(s => [s.employee_id, Number(s.monthly_gross || 0)]));
    const activeMap = new Map(activeCounts.map(a => [a.employee_id, { count: Number(a.cnt || 0), remaining: Number(a.rem || 0) }]));
    return rows.map(r => {
      const monthlyGross = grossMap.get(r.employee_id) || 0;
      const maxRecommended = monthlyGross > 0 ? round2(monthlyGross * 3) : null;
      const principal = Number(r.principal_amount);
      const act = activeMap.get(r.employee_id) || { count: 0, remaining: 0 };
      const capWarning = maxRecommended && principal > maxRecommended
        ? `Exceeds 3× monthly gross cap (${maxRecommended.toLocaleString('en-IN')})`
        : null;
      return {
        ...r,
        principal_amount: principal,
        emi_amount: Number(r.emi_amount),
        total_installments: Number(r.total_installments),
        paid_installments: Number(r.paid_installments),
        remaining_balance: Number(r.remaining_balance),
        eligibility: {
          monthlyGross,
          maxRecommended,
          activeLoansCount: act.count,
          activeOutstanding: act.remaining,
          capWarning,
        },
      };
    });
  }

  app.get('/api/self/loans/paged',auth,wrap(async(req,res)=>{
    const emp=await linked(requestScopedDb(db,req.user).query,req.user),c=req.user.company_id;
    const result=await financeApprovalPage(requestScopedDb(db,req.user).query,req.query,c,'l.employee_id=?','loans',[emp.id]);result.items=await enrichLoansWithEligibility(requestScopedDb(db,req.user).query,c,result.items);res.json(result);
  }));
  app.get('/api/self/loans', auth, wrap(async (req, res) => {
    const emp = await linked(requestScopedDb(db,req.user).query, req.user);
    const rows = await requestScopedDb(db,req.user).query(
      'SELECT * FROM employee_loans WHERE company_id=? AND employee_id=? ORDER BY created_at DESC LIMIT 100',
      [req.user.company_id, emp.id]
    );
    res.json(await enrichLoansWithEligibility(requestScopedDb(db,req.user).query, req.user.company_id, rows));
  }));

  app.post('/api/self/loans', auth, wrap(async (req, res) => {
    const d = loanCreateSchema.parse(req.body);
    const id = randomUUID();
    const now = new Date().toISOString();
    const principal = round2(d.principalAmount);
    const emi = round2(principal / d.totalInstallments);
    if (emi <= 0 || principal <= 0) throw fail('Principal and installment amounts must be at least 0.01.', 400);
    let requiresL2 = 1;
    let eligibilityWarning = null;
    await requestScopedDb(db,req.user).transaction(async q => {
      const emp = await linked(q, req.user);
      const rule = await getWorkflowRule(q, req.user.company_id, 'loan');
      requiresL2 = rule.enabled && principal >= Number(rule.threshold_value ?? 25000) ? 1 : 0;
      const activeStructs = await q("SELECT monthly_gross FROM employee_salary_structures WHERE company_id=? AND employee_id=? AND status='Active' ORDER BY effective_from DESC LIMIT 1", [req.user.company_id, emp.id]);
      const openLoans = await q("SELECT COUNT(*) AS cnt FROM employee_loans WHERE company_id=? AND employee_id=? AND status IN ('Active','Paused')", [req.user.company_id, emp.id]);
      const gross = Number(activeStructs[0]?.monthly_gross || 0);
      if (gross > 0 && principal > gross * 6) {
        throw fail(`Requested amount exceeds maximum loan eligibility cap (6× monthly gross: ${round2(gross * 6).toLocaleString('en-IN')}).`, 400);
      }
      if (Number(openLoans[0]?.cnt || 0) >= 3) {
        throw fail('Maximum of 3 concurrent active/paused loans reached. Foreclose or complete an existing loan first.', 409);
      }
      if (gross > 0 && principal > gross * 3) {
        eligibilityWarning = 'Exceeds standard 3× monthly gross guideline; requires Finance review.';
      }
      await q(
        `INSERT INTO employee_loans(id,company_id,employee_id,loan_type,principal_amount,emi_amount,total_installments,paid_installments,remaining_balance,start_period,status,approval_stage,requires_l2,reason,created_at)
         VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        [id, req.user.company_id, emp.id, d.loanType, principal, emi, d.totalInstallments, 0, principal, d.startPeriod, 'Pending', 'Manager', requiresL2, d.reason, now]
      );
      await audit(q, req.user, 'loan.requested', id);
    });
    res.status(201).json({ id, emiAmount: emi, requiresL2: Boolean(requiresL2), eligibilityWarning });
  }));

  // Manager L1 approval for direct-report Salary Advances & Loans (Manager -> HR -> Finance chain)
  app.get('/api/team/loans/paged', auth, managerOnly, wrap(async (req,res)=>{
    const mgr=await linked(requestScopedDb(db,req.user).query,req.user),c=req.user.company_id,scope=await approvalTeamPredicate(requestScopedDb(db,req.user).query,c,mgr.id,'l.employee_id','l.company_id');
    const result=await financeApprovalPage(requestScopedDb(db,req.user).query,req.query,c,scope,'loans');result.items=await enrichLoansWithEligibility(requestScopedDb(db,req.user).query,c,result.items);res.json(result);
  }));
  app.get('/api/team/loans', auth, managerOnly, wrap(async (req, res) => {
    const mgr = await linked(requestScopedDb(db,req.user).query, req.user);
    const scope=await approvalTeamPredicate(requestScopedDb(db,req.user).query,req.user.company_id,mgr.id,'l.employee_id','l.company_id');
    const rows = await requestScopedDb(db,req.user).query(
      `SELECT l.*, e.employee_number, e.display_name
       FROM employee_loans l
       JOIN reporting_lines rl ON rl.employee_id=l.employee_id AND rl.company_id=l.company_id
       JOIN employees e ON e.id=l.employee_id AND e.company_id=l.company_id
       WHERE ${scope} AND l.company_id=?
       ORDER BY l.created_at DESC LIMIT 200`,
      [req.user.company_id]
    );
    res.json(await enrichLoansWithEligibility(requestScopedDb(db,req.user).query, req.user.company_id, rows));
  }));

  app.post('/api/team/loans/:id/decision', auth, managerOnly, wrap(async (req, res) => {
    const id = z.string().uuid().parse(req.params.id);
    const d = z.object({ decision: z.enum(['Manager Approved', 'Rejected']), note: text(1, 300) }).parse(req.body);
    await requestScopedDb(db,req.user).transaction(async q => {
      await q('UPDATE companies SET name=name WHERE id=?', [req.user.company_id]);
      const mgr = await linked(q, req.user);
      const scope=await approvalTeamPredicate(q,req.user.company_id,mgr.id,'e.id','e.company_id');
      const rows = await q('SELECT * FROM employee_loans WHERE id=? AND company_id=?', [id, req.user.company_id]);
      if (!rows.length) throw fail('Loan / advance record not found.', 404);
      const loan = rows[0];
      if (loan.employee_id === mgr.id) throw fail('You cannot approve your own salary advance or loan.', 403);
      if (loan.status !== 'Pending') throw fail('Only Pending loan requests can be decided by a manager.', 409);
      const rep = await q(`SELECT e.id FROM employees e WHERE e.company_id=? AND e.id=? AND ${scope}`, [req.user.company_id, loan.employee_id]);
      if (!rep.length) throw fail('Employee is not in your reporting team.', 403);
      const now = new Date().toISOString();
      if (d.decision === 'Manager Approved') {
        await q(
          "UPDATE employee_loans SET status='Manager Approved', approval_stage='HR', manager_approved_by=?, manager_approved_at=?, l1_approved_by=?, l1_approved_at=?, decision_note=? WHERE id=? AND company_id=?",
          [req.user.id, now, req.user.id, now, d.note, id, req.user.company_id]
        );
        await audit(q, req.user, 'loan.manager_approved', id);
      } else {
        await q(
          "UPDATE employee_loans SET status='Rejected', approval_stage='Completed', decision_note=?, approved_by=?, approved_at=? WHERE id=? AND company_id=?",
          [d.note, req.user.id, now, id, req.user.company_id]
        );
        await audit(q, req.user, 'loan.rejected', id);
      }
    });
    res.status(204).end();
  }));

  app.get('/api/loans/paged',auth,can('payroll.read','payroll.prepare','people.read'),wrap(async(req,res)=>{
    const c=req.user.company_id,result=await financeApprovalPage(requestScopedDb(db,req.user).query,req.query,c,'1=1','loans');result.items=await enrichLoansWithEligibility(requestScopedDb(db,req.user).query,c,result.items);res.json(result);
  }));
  app.get('/api/loans', auth, can('payroll.read', 'payroll.prepare', 'people.read'), wrap(async (req, res) => {
    const rows = await requestScopedDb(db,req.user).query(
      `SELECT l.*, e.employee_number, e.display_name
       FROM employee_loans l
       JOIN employees e ON e.id=l.employee_id AND e.company_id=l.company_id
       WHERE l.company_id=?
       ORDER BY l.created_at DESC LIMIT 200`,
      [req.user.company_id]
    );
    res.json(await enrichLoansWithEligibility(requestScopedDb(db,req.user).query, req.user.company_id, rows));
  }));

  app.post('/api/loans/:id/decision', auth, can('payroll.prepare', 'payroll.close', 'people.write'), wrap(async (req, res) => {
    const id = z.string().uuid().parse(req.params.id);
    const d = z.object({
      decision: z.enum(['HR Approved', 'Active', 'Paused', 'Rejected', 'Closed']),
      note: text(1, 300),
    }).parse(req.body);

    await requestScopedDb(db,req.user).transaction(async q => {
      await q('UPDATE companies SET name=name WHERE id=?', [req.user.company_id]);
      const rows = await q('SELECT * FROM employee_loans WHERE id=? AND company_id=?', [id, req.user.company_id]);
      if (!rows.length) throw fail('Loan / advance record not found.', 404);
      const loan = rows[0];
      const own = await q('SELECT employee_id FROM employee_accounts WHERE user_id=? AND company_id=?', [req.user.id, req.user.company_id]);
      if (own.length && own[0].employee_id === loan.employee_id) throw fail('A different administrator must decide your own loan.', 403);
      const now = new Date().toISOString();

      await requireManagerReview(q, req.user.company_id, loan);
      if (d.decision === 'Rejected' && !['Pending','Manager Approved','HR Approved'].includes(loan.status)) {
        throw fail('Only a loan awaiting approval can be rejected.', 409);
      }
      if (d.decision === 'HR Approved') {
        if (!['Pending', 'Manager Approved'].includes(loan.status)) {
          throw fail(`Cannot mark loan in status "${loan.status}" as HR Approved.`, 409);
        }
        await q(
          "UPDATE employee_loans SET status='HR Approved', approval_stage='Finance', hr_approved_by=?, hr_approved_at=?, decision_note=? WHERE id=? AND company_id=?",
          [req.user.id, now, d.note, id, req.user.company_id]
        );
        await audit(q, req.user, 'loan.hr_approved', id);
      } else if (d.decision === 'Paused') {
        if (loan.status !== 'Active') throw fail('Only Active loans can have EMI deductions paused.', 409);
        await q(
          "UPDATE employee_loans SET status='Paused', paused_at=?, pause_reason=?, decision_note=? WHERE id=? AND company_id=?",
          [now, d.note, d.note, id, req.user.company_id]
        );
        await audit(q, req.user, 'loan.emi_paused', id);
      } else if (d.decision === 'Active') {
        const isResume = loan.status === 'Paused';
        if (loan.status === 'Manager Approved') throw fail('HR approval is required before activation.', 409);
        if (!['Pending', 'HR Approved', 'Paused'].includes(loan.status)) {
          throw fail(`Cannot activate loan in status "${loan.status}".`, 409);
        }
        if (!isResume) {
          const open = await q("SELECT COUNT(*) AS cnt FROM employee_loans WHERE company_id=? AND employee_id=? AND status IN ('Active','Paused')", [req.user.company_id, loan.employee_id]);
          if (Number(open[0].cnt) >= 3) throw fail('Maximum of 3 concurrent active/paused loans reached.', 409);
        }
        await q(
          "UPDATE employee_loans SET status='Active', approval_stage='Completed', paused_at=NULL, pause_reason=NULL, decision_note=?, approved_by=?, approved_at=? WHERE id=? AND company_id=?",
          [d.note, req.user.id, now, id, req.user.company_id]
        );
        await audit(q, req.user, isResume ? 'loan.emi_resumed' : 'loan.active', id);
      } else if (d.decision === 'Closed') {
        if (!['Active', 'Paused'].includes(loan.status)) throw fail('Only Active or Paused loans can be foreclosed.', 409);
        await q(
          "UPDATE employee_loans SET status='Closed', approval_stage='Completed', remaining_balance=0, foreclosed_at=?, foreclosure_note=?, decision_note=?, approved_by=?, approved_at=? WHERE id=? AND company_id=?",
          [now, d.note, d.note, req.user.id, now, id, req.user.company_id]
        );
        await audit(q, req.user, 'loan.foreclosed', id);
      } else {
        await q(
          "UPDATE employee_loans SET status='Rejected', approval_stage='Completed', decision_note=?, approved_by=?, approved_at=? WHERE id=? AND company_id=?",
          [d.note, req.user.id, now, id, req.user.company_id]
        );
        await audit(q, req.user, 'loan.rejected', id);
      }
    });
    res.status(204).end();
  }));

  // ==================== 5. HR HELPDESK / EMPLOYEE TICKETS ====================
  app.get('/api/self/tickets', auth, wrap(async (req, res) => {
    const emp = await linked(requestScopedDb(db,req.user).query, req.user);
    const rows = await requestScopedDb(db,req.user).query(
      `SELECT t.*, u.display_name AS assigned_name,
              (SELECT COUNT(*) FROM helpdesk_comments c WHERE c.ticket_id=t.id AND c.is_internal=0) AS comment_count
       FROM helpdesk_tickets t
       LEFT JOIN users u ON u.id=t.assigned_to
       WHERE t.company_id=? AND t.employee_id=?
       ORDER BY t.updated_at DESC LIMIT 100`,
      [req.user.company_id, emp.id]
    );
    res.json(rows.map(r => ({ ...r, comment_count: Number(r.comment_count || 0) })));
  }));

  app.post('/api/self/tickets', auth, wrap(async (req, res) => {
    const d = z.object({
      category: z.enum(['Payroll & Tax', 'Attendance & Shift', 'Leave & Holidays', 'HR Documents', 'IT & Access', 'Facilities', 'General HR']),
      priority: z.enum(['Low', 'Normal', 'High', 'Urgent']).default('Normal'),
      subject: text(3, 180),
      description: text(5, 4000),
    }).parse(req.body);
    const id = randomUUID();
    const now = new Date().toISOString();
    let ticketNumber = '';
    await requestScopedDb(db,req.user).transaction(async q => {
      const emp = await linked(q, req.user);
      await q('UPDATE companies SET name=name WHERE id=?', [req.user.company_id]);
      const cnt = await q('SELECT COUNT(*) AS n FROM helpdesk_tickets WHERE company_id=?', [req.user.company_id]);
      ticketNumber = `HD-${String(Number(cnt[0].n || 0) + 101).padStart(4, '0')}`;
      await q(
        `INSERT INTO helpdesk_tickets(id,company_id,ticket_number,employee_id,category,priority,subject,description,status,created_at,updated_at)
         VALUES(?,?,?,?,?,?,?,?,?,?,?)`,
        [id, req.user.company_id, ticketNumber, emp.id, d.category, d.priority, d.subject, d.description, 'Open', now, now]
      );
      await audit(q, req.user, 'helpdesk.ticket_created', id);
    });
    res.status(201).json({ id, ticketNumber });
  }));

  app.get('/api/helpdesk/tickets', auth, can('people.read', 'attendance.read'), wrap(async (req, res) => {
    const rows = await requestScopedDb(db,req.user).query(
      `SELECT t.*, e.employee_number, e.display_name AS employee_name, u.display_name AS assigned_name,
              (SELECT COUNT(*) FROM helpdesk_comments c WHERE c.ticket_id=t.id) AS comment_count
       FROM helpdesk_tickets t
       JOIN employees e ON e.id=t.employee_id AND e.company_id=t.company_id
       LEFT JOIN users u ON u.id=t.assigned_to
       WHERE t.company_id=?
       ORDER BY CASE t.status WHEN 'Open' THEN 0 WHEN 'In Progress' THEN 1 ELSE 2 END, t.updated_at DESC LIMIT 300`,
      [req.user.company_id]
    );
    res.json(rows.map(r => ({ ...r, comment_count: Number(r.comment_count || 0) })));
  }));

  app.get('/api/helpdesk/tickets/:id', auth, wrap(async (req, res) => {
    const id = z.string().uuid().parse(req.params.id);
    const rows = await requestScopedDb(db,req.user).query(
      `SELECT t.*, e.employee_number, e.display_name AS employee_name, u.display_name AS assigned_name
       FROM helpdesk_tickets t
       JOIN employees e ON e.id=t.employee_id AND e.company_id=t.company_id
       LEFT JOIN users u ON u.id=t.assigned_to
       WHERE t.id=? AND t.company_id=?`,
      [id, req.user.company_id]
    );
    if (!rows.length) throw fail('Ticket not found.', 404);
    const ticket = rows[0];
    const isAgent = req.user.permissions.some(p => ['people.read', 'attendance.read'].includes(p));
    if (!isAgent) {
      const emp = await linked(requestScopedDb(db,req.user).query, req.user);
      if (emp.id !== ticket.employee_id) throw fail('Access denied.', 403);
    }
    const comments = await requestScopedDb(db,req.user).query(
      `SELECT id, author_id, author_name, is_internal, body, created_at
       FROM helpdesk_comments
       WHERE company_id=? AND ticket_id=?${isAgent ? '' : ' AND is_internal=0'}
       ORDER BY created_at ASC`,
      [req.user.company_id, id]
    );
    res.json({ ticket, comments: comments.map(c => ({ ...c, isInternal: Boolean(Number(c.is_internal)) })) });
  }));

  app.post('/api/helpdesk/tickets/:id/comments', auth, wrap(async (req, res) => {
    const id = z.string().uuid().parse(req.params.id);
    const d = z.object({ body: text(1, 2000), isInternal: z.boolean().optional() }).parse(req.body);
    const commentId = randomUUID();
    const now = new Date().toISOString();
    await requestScopedDb(db,req.user).transaction(async q => {
      await q('UPDATE companies SET name=name WHERE id=?', [req.user.company_id]);
      const rows = await q('SELECT id, employee_id, status FROM helpdesk_tickets WHERE id=? AND company_id=?', [id, req.user.company_id]);
      if (!rows.length) throw fail('Ticket not found.', 404);
      const isAgent = req.user.permissions.some(p => ['people.write', 'attendance.write'].includes(p));
      if (!isAgent) {
        const emp = await linked(q, req.user);
        if (emp.id !== rows[0].employee_id) throw fail('Access denied.', 403);
      }
      if (rows[0].status === 'Closed') throw fail('Reopen the ticket before replying.', 409);
      if (d.isInternal && !isAgent) throw fail('Only helpdesk staff can add internal notes.', 403);
      const isInternal = isAgent && d.isInternal ? 1 : 0;
      await q(
        'INSERT INTO helpdesk_comments(id,company_id,ticket_id,author_id,author_name,is_internal,body,created_at) VALUES(?,?,?,?,?,?,?,?)',
        [commentId, req.user.company_id, id, req.user.id, req.user.display_name, isInternal, d.body, now]
      );
      await q('UPDATE helpdesk_tickets SET updated_at=? WHERE id=? AND company_id=?', [now, id, req.user.company_id]);
      await audit(q, req.user, 'helpdesk.comment_added', id);
    });
    res.status(201).json({ id: commentId });
  }));

  app.patch('/api/helpdesk/tickets/:id', auth, can('people.write', 'attendance.write'), wrap(async (req, res) => {
    const id = z.string().uuid().parse(req.params.id);
    const d = z.object({
      status: z.enum(['Open', 'In Progress', 'Resolved', 'Closed']).optional(),
      priority: z.enum(['Low', 'Normal', 'High', 'Urgent']).optional(),
      assignToMe: z.boolean().optional(),
      resolutionNote: z.string().trim().max(500).optional().nullable(),
    }).parse(req.body);

    await requestScopedDb(db,req.user).transaction(async q => {
      await q('UPDATE companies SET name=name WHERE id=?', [req.user.company_id]);
      const rows = await q('SELECT * FROM helpdesk_tickets WHERE id=? AND company_id=?', [id, req.user.company_id]);
      if (!rows.length) throw fail('Ticket not found.', 404);
      const cur = rows[0];
      const nextStatus = d.status ?? cur.status;
      const now = new Date().toISOString();
      const resolvedAt = (nextStatus === 'Resolved' || nextStatus === 'Closed') ? (cur.resolved_at || now) : null;
      await q(
        'UPDATE helpdesk_tickets SET status=?, priority=?, assigned_to=?, resolution_note=?, resolved_at=?, updated_at=? WHERE id=? AND company_id=?',
        [
          nextStatus,
          d.priority ?? cur.priority,
          d.assignToMe ? req.user.id : cur.assigned_to,
          resolvedAt ? (d.resolutionNote !== undefined ? d.resolutionNote : cur.resolution_note) : null,
          resolvedAt,
          now,
          id,
          req.user.company_id,
        ]
      );
      await audit(q, req.user, `helpdesk.status_${nextStatus.toLowerCase().replace(/\s+/g, '_')}`, id);
    });
    res.status(204).end();
  }));
}
