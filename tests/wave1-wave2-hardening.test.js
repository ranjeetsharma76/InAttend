import test from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase } from '../server/database.js';
import { createApp } from '../server/app.js';
import { generateTotp } from '../server/security-governance.js';
import { isEncryptedSecret, decryptSecret } from '../server/crypto-vault.js';
import { assertPublicHostname } from '../server/analytics-alerts.js';

const origin = 'http://localhost:3000';
const cookie = r => (r.headers.get('set-cookie') || '').split(';')[0];

// Minimal valid 1x1 PNG & minimal PDF header
const VALID_PNG_DATA_URL = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const VALID_PDF_DATA_URL = `data:application/pdf;base64,${Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF').toString('base64')}`;
const SPOOFED_PDF_DATA_URL = `data:application/pdf;base64,${Buffer.from('<script>alert(1)</script>').toString('base64')}`;
const VALID_JPEG_SELFIE = `data:image/jpeg;base64,${Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01]).toString('base64')}`;

test('Wave 1 & 2 Hardening: Encryption at rest, Kiosk lockout & lazy selfies, magic-byte uploads, security headers, and consolidated notifications', async t => {
  process.env.INATTEND_SECRET_KEY = 'wave1-test-vault-secret-key-at-least-32-chars!!';
  const db = await openDatabase({ sqlitePath: ':memory:' });
  const app = createApp(db, { setupKey: '0123456789abcdef0123456789abcdef' });
  const server = app.listen(0);
  t.after(() => new Promise(r => server.close(() => db.close().then(r))));
  const base = `http://127.0.0.1:${server.address().port}`;

  const req = (path, method = 'GET', body, auth = '') =>
    fetch(base + path, {
      method,
      headers: {
        origin,
        ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
        ...(auth ? { cookie: auth } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });

  // 1. Setup & Security Headers (must include CSP/Referrer/Permissions, must NOT include X-Frame-Options)
  let r = await req('/api/setup', 'POST', {
    setupKey: '0123456789abcdef0123456789abcdef',
    companyName: 'Hardened Corp',
    username: 'admin',
    displayName: 'Admin User',
    password: 'StrongPassword!123',
  });
  assert.equal(r.status, 201);
  assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(r.headers.get('referrer-policy'), 'strict-origin-when-cross-origin');
  assert.ok((r.headers.get('permissions-policy') || '').includes('camera=(self)'));
  assert.ok((r.headers.get('content-security-policy') || '').includes("default-src 'self'"));
  assert.equal(r.headers.get('x-frame-options'), null, 'X-Frame-Options must not block iframe previews');

  r = await req('/api/login', 'POST', { username: 'admin', password: 'StrongPassword!123' });
  assert.equal(r.status, 200);
  const adminCookie = cookie(r);

  // 2. MFA TOTP secret stored encrypted at rest & still verifies end-to-end
  r = await req('/api/self/mfa/setup', 'POST', {}, adminCookie);
  assert.equal(r.status, 200);
  const mfaSetup = await r.json();
  assert.ok(mfaSetup.secret);

  const mfaDbRows = await db.query('SELECT secret_base32 FROM user_mfa');
  assert.equal(mfaDbRows.length, 1);
  assert.equal(isEncryptedSecret(mfaDbRows[0].secret_base32), true, 'MFA secret must be encrypted at rest');
  assert.notEqual(mfaDbRows[0].secret_base32, mfaSetup.secret);
  assert.equal(decryptSecret(mfaDbRows[0].secret_base32), mfaSetup.secret);

  r = await req('/api/self/mfa/enable', 'POST', { code: generateTotp(mfaSetup.secret) }, adminCookie);
  assert.equal(r.status, 200);
  const mfaEnable = await r.json();
  assert.equal(mfaEnable.enabled, true);

  // 3. Alert channel secret stored encrypted at rest, sanitized in API response, and DNS private-IP blocked
  r = await req('/api/alerts/channels', 'POST', {
    name: 'Ops Webhook',
    kind: 'webhook',
    url: 'https://hooks.example.com/inattend',
    secret: 'whsec_super_sensitive_signing_token',
  }, adminCookie);
  assert.equal(r.status, 201);
  const ch = await r.json();
  assert.equal(ch.config.hasSecret, true);
  assert.equal(ch.config.secret, undefined);

  const chDbRows = await db.query('SELECT config_json FROM alert_channels WHERE id=?', [ch.id]);
  const storedCfg = JSON.parse(chDbRows[0].config_json);
  assert.equal(isEncryptedSecret(storedCfg.secret), true, 'Webhook secret must be encrypted at rest');
  assert.equal(decryptSecret(storedCfg.secret), 'whsec_super_sensitive_signing_token');

  r = await req('/api/alerts/channels', 'POST', {name:'SMTP privacy',kind:'smtp',host:'smtp.example.com',fromAddress:'noreply@example.com',password:'smtp-private-test'}, adminCookie);
  assert.equal(r.status,201);const smtp=await r.json();assert.equal(smtp.config.hasPassword,true);assert.ok(!JSON.stringify(smtp).includes('smtp-private-test'));
  r = await req('/api/alerts/channels', 'POST', {name:'WhatsApp privacy',kind:'whatsapp',url:'https://graph.example.com/messages',bearerToken:'whatsapp-private-test'}, adminCookie);
  assert.equal(r.status,201);const whatsapp=await r.json();assert.equal(whatsapp.config.hasToken,true);assert.ok(!JSON.stringify(whatsapp).includes('whatsapp-private-test'));
  r=await req('/api/alerts/channels','GET',undefined,adminCookie);const channelsText=await r.text();assert.ok(!channelsText.includes('smtp-private-test'));assert.ok(!channelsText.includes('whatsapp-private-test'));

  await assert.rejects(() => assertPublicHostname('127.0.0.1'));
  await assert.rejects(() => assertPublicHostname('169.254.169.254'));
  await assert.rejects(() => assertPublicHostname('localhost'));

  // 4. Create site + employee + kiosk PIN -> test selfie omission on overview, on-demand selfie fetch, and 5-failure PIN lockout
  r = await req('/api/org/sites', 'GET', undefined, adminCookie);
  const sites = await r.json();
  const siteId = sites[0].id;

  r = await req('/api/employees', 'POST', {
    employeeNumber: 'EMP-K1',
    displayName: 'Kiran Kiosk',
    email: 'kiran@hardened.test',
    hireDate: '2024-01-01',
    siteId,
  }, adminCookie);
  assert.equal(r.status, 201);
  const emp = await r.json();

  r = await req(`/api/kiosk/employees/${emp.id}/pin`, 'POST', { pin: '4321' }, adminCookie);
  assert.equal(r.status, 200);

  // Valid kiosk punch with selfie
  r = await req('/api/kiosk/punch', 'POST', {
    siteId,
    employeeNumber: 'EMP-K1',
    pin: '4321',
    direction: 'IN',
    selfieData: VALID_JPEG_SELFIE,
  }, adminCookie);
  assert.equal(r.status, 201);
  const punch = await r.json();
  assert.equal(punch.hasSelfie, true);

  // Overview must NOT leak raw selfie_data payload in bulk list
  r = await req('/api/kiosk/overview', 'GET', undefined, adminCookie);
  assert.equal(r.status, 200);
  const overview = await r.json();
  assert.equal(overview.recent.length, 1);
  assert.equal(overview.recent[0].has_selfie, 1);
  assert.equal(overview.recent[0].selfie_data, undefined, 'Overview must omit raw selfie_data');

  // On-demand selfie endpoint returns the verified photo
  r = await req(`/api/kiosk/punches/${punch.id}/selfie`, 'GET', undefined, adminCookie);
  assert.equal(r.status, 200);
  const selfieResp = await r.json();
  assert.equal(selfieResp.selfieData, VALID_JPEG_SELFIE);

  // 5 consecutive wrong PINs trigger 429 lockout on the 6th attempt
  for (let i = 0; i < 5; i++) {
    r = await req('/api/kiosk/punch', 'POST', {
      siteId,
      employeeNumber: 'EMP-K1',
      pin: '9999',
      direction: 'OUT',
    }, adminCookie);
    assert.equal(r.status, 401);
  }
  r = await req('/api/kiosk/punch', 'POST', {
    siteId,
    employeeNumber: 'EMP-K1',
    pin: '4321',
    direction: 'OUT',
  }, adminCookie);
  assert.equal(r.status, 429, '6th attempt must be rate-limited even with correct PIN during lockout');

  // 5. Attachment magic-byte validation rejects spoofed PDF content and accepts real PDF/PNG
  r = await req(`/api/employees/${emp.id}/documents`, 'POST', {
    title: 'Spoofed Document',
    category: 'PAN Card',
    fileName: 'fake.pdf',
    mimeType: 'application/pdf',
    fileData: SPOOFED_PDF_DATA_URL,
  }, adminCookie);
  assert.equal(r.status, 400);
  const spoofErr = await r.json();
  assert.match(spoofErr.error, /does not match the declared file type/i);

  r = await req(`/api/employees/${emp.id}/documents`, 'POST', {
    title: 'Genuine PDF Offer',
    category: 'Offer Letter',
    fileName: 'offer.pdf',
    mimeType: 'application/pdf',
    fileData: VALID_PDF_DATA_URL,
  }, adminCookie);
  assert.equal(r.status, 201);

  r = await req(`/api/employees/${emp.id}/documents`, 'POST', {
    title: 'Genuine PNG ID',
    category: 'PAN Card',
    fileName: 'id.png',
    mimeType: 'image/png',
    fileData: VALID_PNG_DATA_URL,
  }, adminCookie);
  assert.equal(r.status, 201);

  // 6. Consolidated /api/notifications/summary endpoint returns notices and badge counters in one request
  r = await req('/api/notifications/summary', 'GET', undefined, adminCookie);
  assert.equal(r.status, 200);
  const summary = await r.json();
  assert.ok(Array.isArray(summary.notices));
  assert.equal(typeof summary.badges, 'object');
  assert.ok('hrLeave' in summary.badges && 'devices' in summary.badges && 'payroll' in summary.badges);
  assert.ok(summary.notices.some(n => n.id === 'key'), 'Should report configured setup key to system admin');
});
