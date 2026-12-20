import assert from 'node:assert/strict';
import test from 'node:test';
import { createApp } from '../server/app.js';
import { openDatabase } from '../server/database.js';
import { runScheduledMaintenanceTick } from '../server/scheduler.js';

const SETUP_KEY = 'S'.repeat(32);
const ORIGIN = 'http://localhost:3000';

async function startTestServer() {
  const db = await openDatabase({ provider: 'sqlite', sqlitePath: ':memory:' });
  const app = createApp(db, { setupKey: SETUP_KEY, allowedOrigins: [ORIGIN] });
  const server = await new Promise(resolve => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  const req = async (path, { method = 'GET', body, cookie } = {}) => {
    const headers = { origin: ORIGIN };
    if (body !== undefined) headers['content-type'] = 'application/json';
    if (cookie) headers.cookie = cookie;
    const res = await fetch(`${base}${path}`, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    let json = null;
    try { json = text ? JSON.parse(text) : null; } catch {}
    return { status: res.status, json, text, setCookie: res.headers.get('set-cookie') || '' };
  };
  return { db, server, req, close: async () => { server.close(); await db.close(); } };
}

function cookiePair(setCookie) {
  return String(setCookie || '').split(';')[0];
}

test('Onboarding, Upcoming Joiners readiness, DOCX magic-byte validation, Preboarding self-upload, and DOJ auto-activation', async () => {
  const env = await startTestServer();
  try {
    // 1. Setup & login as HR Admin
    const setupRes = await env.req('/api/setup', {
      method: 'POST',
      body: { setupKey: SETUP_KEY, companyName: 'Acme Onboarding Ltd', username: 'hradmin', displayName: 'HR Admin', password: 'StrongPassword#123' },
    });
    assert.equal(setupRes.status, 201);
    const loginRes = await env.req('/api/login', {
      method: 'POST',
      body: { username: 'hradmin', password: 'StrongPassword#123' },
    });
    assert.equal(loginRes.status, 200);
    const hrCookie = cookiePair(loginRes.setCookie);

    // 2. Create a future Preboarding joiner with Field Duty, WhatsApp, and Biometric ID
    const tomorrow = new Date(Date.now() + 2 * 86400000).toISOString().slice(0, 10);
    const empRes = await env.req('/api/employees', {
      method: 'POST',
      cookie: hrCookie,
      body: {
        firstName: 'Meera',
        lastName: 'Nair',
        email: 'meera.nair@acme.com',
        phone: '+919876543210',
        whatsappNumber: '+919876543210',
        workModeDefault: 'Field',
        accessMode: 'preboarding_doj',
        biometricCode: 'BIO-7788',
        hireDate: tomorrow,
      },
    });
    assert.equal(empRes.status, 201);
    assert.equal(empRes.json.status, 'Preboarding');
    const empId = empRes.json.id;

    // 3. Verify Upcoming Joiners returns Meera with missing documents & setup flags
    const upRes = await env.req('/api/onboarding/upcoming-joiners', { cookie: hrCookie });
    assert.equal(upRes.status, 200);
    assert.equal(upRes.json.summary.total, 1);
    assert.equal(upRes.json.summary.preboardingCount, 1);
    const meera = upRes.json.joiners.find(j => j.id === empId);
    assert.ok(meera);
    assert.equal(meera.readiness.missingDocuments, true);
    assert.equal(meera.readiness.hasBiometric, true);
    assert.equal(meera.readiness.hasWhatsApp, true);

    // 4. Provision Preboarding ESS login for Meera
    const accRes = await env.req('/api/employee-accounts', {
      method: 'POST',
      cookie: hrCookie,
      body: { employeeId: empId, username: 'meera.nair', password: 'MeeraPassword#123', role: 'employee', notifyHr: false, notifyManager: false, notifyEmployee: false },
    });
    assert.equal(accRes.status, 201);

    // 5. Log in as Meera (Preboarding status)
    const meeraLogin = await env.req('/api/login', {
      method: 'POST',
      body: { username: 'meera.nair', password: 'MeeraPassword#123' },
    });
    assert.equal(meeraLogin.status, 200);
    const meeraCookie = cookiePair(meeraLogin.setCookie);

    // 5a. Preboarding employee CANNOT punch attendance before Day 1
    const punchRes = await env.req('/api/self/punches', {
      method: 'POST',
      cookie: meeraCookie,
      body: { direction: 'IN', workMode: 'Field' },
    });
    assert.equal(punchRes.status, 403);

    // 5b. Spoofed DOCX (non-ZIP header) must be rejected with 400
    const DOCX_MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
    const spoofedDocx = `data:${DOCX_MIME};base64,${Buffer.from('NOT_A_ZIP_FILE').toString('base64')}`;
    const badDocRes = await env.req('/api/self/documents', {
      method: 'POST',
      cookie: meeraCookie,
      body: { category: 'Offer Letter', slotKey: 'offer_letter', title: 'Signed Offer', fileName: 'offer.docx', mimeType: DOCX_MIME, fileData: spoofedDocx },
    });
    assert.equal(badDocRes.status, 400);

    // 5c. Valid DOCX + PDF batch upload succeeds for Preboarding employee
    const validDocx = `data:${DOCX_MIME};base64,${Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00, 0x06, 0x00]).toString('base64')}`;
    const validPdf = `data:application/pdf;base64,${Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\n').toString('base64')}`;
    const batchRes = await env.req('/api/self/documents/batch', {
      method: 'POST',
      cookie: meeraCookie,
      body: {
        items: [
          { category: 'Offer Letter', slotKey: 'offer_letter', title: 'Signed Offer Letter', fileName: 'signed-offer.docx', mimeType: DOCX_MIME, fileData: validDocx },
          { category: 'PAN Card', slotKey: 'identity_kyc', title: 'PAN Copy', fileName: 'pan.pdf', mimeType: 'application/pdf', fileData: validPdf },
        ],
      },
    });
    assert.equal(batchRes.status, 201);
    assert.equal(batchRes.json.count, 2);

    // 6. HR requests re-upload on one doc with note and verifies the other
    const [offerDocId, panDocId] = batchRes.json.ids;
    const rejRes = await env.req(`/api/documents/${offerDocId}/verify`, {
      method: 'POST',
      cookie: hrCookie,
      body: { status: 'Rejected', reviewNote: 'Signature page missing — please re-upload.' },
    });
    assert.equal(rejRes.status, 204);
    const verRes = await env.req(`/api/documents/${panDocId}/verify`, {
      method: 'POST',
      cookie: hrCookie,
      body: { status: 'Verified', reviewNote: 'Verified against PAN' },
    });
    assert.equal(verRes.status, 204);

    // 7. Verify employee sees Action Required review_note
    const selfDocs = await env.req('/api/self/documents', { cookie: meeraCookie });
    assert.equal(selfDocs.status, 200);
    assert.equal(selfDocs.json.employeeStatus, 'Preboarding');
    const offerDoc = selfDocs.json.documents.find(d => d.id === offerDocId);
    assert.equal(offerDoc.status, 'Rejected');
    assert.match(offerDoc.review_note, /Signature page missing/);

    // 8. Verify scheduler auto-activates Preboarding joiner when DOJ arrives
    const futureTick = await runScheduledMaintenanceTick(env.db, { now: new Date(`${tomorrow}T09:00:00Z`) });
    assert.equal(futureTick.preboardingActivated, 1);

    const empAfter = await env.req(`/api/employees/${empId}`, { cookie: hrCookie });
    assert.equal(empAfter.status, 200);
    assert.equal(empAfter.json.employee.status, 'Active');
  } finally {
    await env.close();
  }
});
