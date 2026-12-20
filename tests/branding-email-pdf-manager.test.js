import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { openDatabase } from '../server/database.js';
import { createApp } from '../server/app.js';
import {
  buildBrandedEmail,
  sanitizeActionUrl,
  sanitizeDeliverySummary,
} from '../server/modules/email/brandedEmailTemplate.js';
import { renderDigest } from '../shared/digest/render.js';
import { sendDirectSmtpEmail } from '../server/analytics-alerts.js';

const TINY_PNG_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

test('email and digest templates are SVG-safe, escape XSS, honor white-label, and redact tokens', () => {
  const std = buildBrandedEmail({
    companyName: '<script>alert(1)</script> Co',
    whiteLabel: false,
    eventType: 'leave_decision',
    subject: 'Leave & Roster <Update>',
    summary: 'Approved for <b>Meera</b>',
    payload: { actionUrl: 'javascript:alert(1)', days: 2 },
  });
  assert.doesNotMatch(std.html, /<svg/i);
  assert.doesNotMatch(std.html, /<script>/i);
  assert.doesNotMatch(std.html, /<img/i);
  assert.match(std.html, /&lt;script&gt;alert\(1\)&lt;\/script&gt; Co/);
  assert.match(std.html, />iA<\/td>/);
  assert.match(std.html, /background:#0D9488/);
  assert.doesNotMatch(std.html, /javascript:/i);
  assert.match(std.html, /via <strong[^>]*>inAttend<\/strong>/);

  const wl = buildBrandedEmail({
    companyName: 'Acme Works',
    whiteLabel: true,
    eventType: 'password_reset',
    subject: 'Reset password',
    summary: 'Click the link below.',
    payload: { resetLink: 'https://example.invalid/reset?token=secret', rawToken: 'secret' },
  });
  assert.doesNotMatch(wl.html, /<svg/i);
  assert.match(wl.html, />AC<\/td>/);
  assert.doesNotMatch(wl.html, /inAttend/);
  assert.match(wl.html, /https:\/\/example\.invalid\/reset\?token=secret/);
  assert.equal(sanitizeActionUrl('//evil.example/x'), '');
  assert.equal(sanitizeActionUrl('/#team'), '/#team');
  assert.doesNotMatch(
    sanitizeDeliverySummary('password_reset', 'rawToken=super-secret-token-value'),
    /super-secret/
  );

  const digest = renderDigest({
    company: 'Acme <Ops>',
    site: 'Plant & HQ',
    date: '2026-12-18',
    metrics: { Present: 14 },
    whiteLabel: true,
  });
  assert.doesNotMatch(digest.html, /<svg/i);
  assert.doesNotMatch(digest.html, /<img/i);
  assert.match(digest.html, /Acme &lt;Ops&gt;/);
  assert.match(digest.html, /Plant &amp; HQ/);
  assert.match(digest.html, />AC<\/td>/);
  assert.doesNotMatch(digest.html, /via <strong/);
});

test('standalone copy removes Indozuki branding and print modals use #0D9488 + CompanyBrandMark', () => {
  const authSrc = readFileSync(new URL('../src/features/Auth.tsx', import.meta.url), 'utf8');
  const guideSrc = readFileSync(new URL('../src/pages/HelpGuidePage.tsx', import.meta.url), 'utf8');
  const previewSrc = readFileSync(
    new URL('../src/features/employees/profile360/PayslipPreviewModal.tsx', import.meta.url),
    'utf8'
  );
  const lettersSrc = readFileSync(new URL('../src/features/DocumentsLetters.tsx', import.meta.url), 'utf8');
  const form16Src = readFileSync(new URL('../src/features/MyPayslips.tsx', import.meta.url), 'utf8');
  const testRoutesSrc = readFileSync(new URL('../server/modules/digest/testRoutes.js', import.meta.url), 'utf8');

  assert.doesNotMatch(authSrc, /by\s+Indozuki|InAttend\s+by\s+Indozuki/i);
  assert.doesNotMatch(guideSrc, /by\s+Indozuki|InAttend\s+by\s+Indozuki/i);
  assert.match(previewSrc, /CompanyBrandMark/);
  assert.match(previewSrc, /InAttendLogo/);
  assert.doesNotMatch(previewSrc, /Building2/);
  assert.match(lettersSrc, /#0D9488/);
  assert.match(form16Src, /#0D9488/);
  assert.match(testRoutesSrc, /html:\s*digest\.rendered\.html/);
  assert.match(testRoutesSrc, /text:\s*digest\.rendered\.text/);
});

test('tenant branding API, unified 4 approvals parity, upcoming holidays, and manager actions work end-to-end', async t => {
  const db = await openDatabase({ sqlitePath: ':memory:' });
  const server = createApp(db, { setupKey: '0123456789abcdef0123456789abcdef' }).listen(0);
  t.after(() => new Promise(r => server.close(() => db.close().then(r))));

  const base = `http://127.0.0.1:${server.address().port}`;
  const password = 'StrongPassword#1';
  const req = (path, body, cookie, method) =>
    fetch(base + path, {
      method: method || (body ? 'POST' : 'GET'),
      headers: {
        origin: 'http://localhost:3000',
        ...(body ? { 'content-type': 'application/json' } : {}),
        ...(cookie ? { cookie } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });

  assert.equal(
    (
      await req('/api/setup', {
        setupKey: '0123456789abcdef0123456789abcdef',
        companyName: 'Standalone Corp',
        username: 'st-admin',
        displayName: 'Admin',
        password,
      })
    ).status,
    201
  );
  const login = async u =>
    (await req('/api/login', { username: u, password })).headers.get('set-cookie').split(';')[0];
  const admin = await login('st-admin');

  async function mkEmp(num, name, role) {
    const r1 = await req(
      '/api/employees',
      { employeeNumber: num, displayName: name, email: `${num.toLowerCase()}@example.invalid` },
      admin
    );
    assert.equal(r1.status, 201);
    const id = (await r1.json()).id;
    const r2 = await req('/api/employee-accounts', { employeeId: id, username: num.toLowerCase(), password, role }, admin);
    assert.equal(r2.status, 201);
    return { id, userId: (await r2.json()).id };
  }

  const mgr = await mkEmp('EMP-001', 'Meera Manager', 'manager');
  const empA = await mkEmp('EMP-002', 'Aarav One', 'employee');
  const empB = await mkEmp('EMP-010', 'Bhavna Two', 'employee');
  assert.equal(
    (await req('/api/reporting-lines', { employeeId: empA.id, managerEmployeeId: mgr.id }, admin, 'PUT')).status,
    204
  );
  assert.equal(
    (await req('/api/reporting-lines', { employeeId: empB.id, managerEmployeeId: mgr.id }, admin, 'PUT')).status,
    204
  );

  // 1. Branding validation & propagation
  const badSvg = await req(
    '/api/org/settings/branding',
    { logoDataUrl: 'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=', whiteLabel: false },
    admin,
    'PUT'
  );
  assert.equal(badSvg.status, 400);

  const okBrand = await req(
    '/api/org/settings/branding',
    { logoDataUrl: TINY_PNG_DATA_URL, whiteLabel: true },
    admin,
    'PUT'
  );
  assert.equal(okBrand.status, 200);
  const brandJson = await okBrand.json();
  assert.equal(brandJson.branding.whiteLabel, true);
  assert.equal(brandJson.branding.logoDataUrl, TINY_PNG_DATA_URL);
  assert.equal(brandJson.branding.shortLogoDataUrl, null);
  const shortLogo=await req('/api/org/settings/branding',{shortLogoDataUrl:TINY_PNG_DATA_URL},admin,'PUT');
  assert.equal(shortLogo.status,200);
  assert.equal((await shortLogo.json()).branding.logoDataUrl,TINY_PNG_DATA_URL);
  assert.equal((await req('/api/org/settings/branding',{shortLogoDataUrl:'data:image/png;base64,ZmFrZQ=='},admin,'PUT')).status,400);

  const statusJson = await (await req('/api/status')).json();
  assert.equal(statusJson.activeCompany.branding.whiteLabel, true);
  assert.equal(statusJson.activeCompany.branding.logoDataUrl, TINY_PNG_DATA_URL);

  const mgrCookie = await login('emp-001');
  const bootJson = await (await req('/api/session/bootstrap', null, mgrCookie)).json();
  assert.equal(bootJson.company.branding.whiteLabel, true);
  assert.equal(bootJson.company.branding.logoDataUrl, TINY_PNG_DATA_URL);
  assert.equal(bootJson.company.branding.shortLogoDataUrl, TINY_PNG_DATA_URL);
  assert.equal((await req('/api/org/settings/branding',{shortLogoDataUrl:null},mgrCookie,'PUT')).status,403);
  const removed=await req('/api/org/settings/branding',{shortLogoDataUrl:null},admin,'PUT');
  const removedBrand=(await removed.json()).branding;
  assert.equal(removedBrand.shortLogoDataUrl,null);assert.equal(removedBrand.logoDataUrl,TINY_PNG_DATA_URL);

  // Safe local SMTP dispatch check (no active SMTP channel -> fails cleanly without external network)
  const companyId = bootJson.company.id;
  const smtpRes = await sendDirectSmtpEmail(db, companyId, {
    to: 'owner@example.invalid',
    subject: 'Test Digest',
    summary: 'Summary',
    html: '<p>Digest HTML</p>',
    text: 'Digest Text',
    eventType: 'daily_owner_digest_test',
  });
  assert.equal(smtpRes.sent, false);

  // 2. Seed 4 pending manager items + 2 holidays + 2 shifts for direct swap
  const now = new Date().toISOString();
  const today = now.slice(0, 10);
  const futureA = new Date(Date.now() + 2 * 86400000).toISOString().slice(0, 10);
  const futureB = new Date(Date.now() + 5 * 86400000).toISOString().slice(0, 10);
  const rosterA = randomUUID();
  const rosterB = randomUUID();
  await db.query(
    'INSERT INTO shift_rosters(id,company_id,employee_id,shift_date,shift_start,shift_end,capture_start,capture_end,grace_minutes,status,created_at,created_by) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)',
    [rosterA, companyId, empA.id, futureA, `${futureA}T03:30:00Z`, `${futureA}T12:00:00Z`, `${futureA}T03:00:00Z`, `${futureA}T13:00:00Z`, 0, 'Published', now, mgr.userId]
  );
  await db.query(
    'INSERT INTO shift_rosters(id,company_id,employee_id,shift_date,shift_start,shift_end,capture_start,capture_end,grace_minutes,status,created_at,created_by) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)',
    [rosterB, companyId, empB.id, futureB, `${futureB}T03:30:00Z`, `${futureB}T12:00:00Z`, `${futureB}T03:00:00Z`, `${futureB}T13:00:00Z`, 0, 'Published', now, mgr.userId]
  );
  await db.query(
    'INSERT INTO leave_requests(id,company_id,employee_id,start_date,end_date,leave_days,reason,calendar_snapshot,status,submitted_by,submitted_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)',
    [randomUUID(), companyId, empA.id, today, today, 1, 'Leave', '{}', 'Pending', empA.userId, now]
  );
  await db.query(
    'INSERT INTO regularization_requests(id,company_id,employee_id,occurred_at,direction,reason,status,submitted_by,submitted_at) VALUES(?,?,?,?,?,?,?,?,?)',
    [randomUUID(), companyId, empA.id, now, 'IN', 'Missed swipe', 'Pending', empA.userId, now]
  );
  await db.query(
    'INSERT INTO work_mode_requests(id,company_id,employee_id,mode,start_date,end_date,reason,status,submitted_by,submitted_at) VALUES(?,?,?,?,?,?,?,?,?,?)',
    [randomUUID(), companyId, empB.id, 'WFH', today, today, 'Focus work', 'Pending', empB.userId, now]
  );
  await db.query(
    'INSERT INTO shift_swap_requests(id,company_id,requester_employee_id,colleague_employee_id,requester_roster_id,colleague_roster_id,reason,status,created_at) VALUES(?,?,?,?,?,?,?,?,?)',
    [randomUUID(), companyId, empA.id, empB.id, rosterA, rosterB, 'Swap', 'PendingManager', now]
  );

  await db.query('INSERT INTO leave_holidays(id,company_id,holiday_date,name) VALUES(?,?,?,?)', [
    randomUUID(),
    companyId,
    futureB,
    'Second Holiday',
  ]);
  await db.query('INSERT INTO leave_holidays(id,company_id,holiday_date,name) VALUES(?,?,?,?)', [
    randomUUID(),
    companyId,
    futureA,
    'First Holiday',
  ]);

  const summaryRes = await (await req('/api/notifications/summary?includeApprovalItems=true', null, mgrCookie)).json();
  assert.equal(summaryRes.badges.approvals, 4);
  assert.equal(summaryRes.managerApprovals.totalPending, 4);
  assert.equal(summaryRes.managerApprovals.items.length, 4);
  assert.equal(
    summaryRes.notices.filter(n => n.workspace === 'manager' && n.category === 'approvals').reduce((a, n) => a + (n.count || 1), 0),
    4
  );

  const upcomingJson = await (await req('/api/team/upcoming-leave', null, mgrCookie)).json();
  assert.equal(upcomingJson.holidays.length, 2);
  assert.equal(upcomingJson.holidays[0].name, 'First Holiday');
  assert.equal(upcomingJson.holidays[1].name, 'Second Holiday');
  assert.equal(upcomingJson.nextHoliday.name, 'First Holiday');

  // 3. Manager action endpoints
  const ctxRes = await (await req('/api/team/action-context', null, mgrCookie)).json();
  assert.equal(ctxRes.members.length, 2);
  assert.ok(ctxRes.rosters.length >= 2);

  const swapRes = await req(
    '/api/team/swaps/direct',
    { rosterAId: rosterA, rosterBId: rosterB, reason: 'Coverage balancing' },
    mgrCookie
  );
  assert.equal(swapRes.status, 409);
  const updatedA = (await db.query('SELECT shift_date FROM shift_rosters WHERE id=?', [rosterA]))[0];
  const updatedB = (await db.query('SELECT shift_date FROM shift_rosters WHERE id=?', [rosterB]))[0];
  assert.equal(updatedA.shift_date, futureA);
  assert.equal(updatedB.shift_date, futureB);
  const behalfRes = await req('/api/team/requests/on-behalf',
    { kind: 'work_mode', employeeId: empA.id, from: futureA, to: futureA, mode: 'OnDuty', reason: 'Client visit' }, mgrCookie);
  assert.equal(behalfRes.status, 201);
  const behalf = await behalfRes.json();
  assert.equal(behalf.status, 'Pending');
  const selfDecision = await req(`/api/team/work-modes/${behalf.id}/decision`, {decision:'Approved',reason:'Review'}, mgrCookie);
  assert.equal(selfDecision.status, 403);
  const outsider = await req('/api/team/requests/on-behalf',
    {kind:'work_mode',employeeId:randomUUID(),from:futureA,to:futureA,mode:'WFH',reason:'Out of scope'}, mgrCookie);
  assert.equal(outsider.status, 404);
  const personal = await req('/api/team/requests/on-behalf',
    {kind:'work_mode',employeeId:mgr.id,from:futureA,to:futureA,mode:'WFH',reason:'Personal request'}, mgrCookie);
  assert.equal(personal.status, 403);
  const duplicate = await req('/api/team/requests/on-behalf',
    {kind:'work_mode',employeeId:empA.id,from:futureA,to:futureA,mode:'WFH',reason:'Duplicate request'}, mgrCookie);
  assert.equal(duplicate.status, 409);
  const empCookie = await login('emp-002');
  assert.equal((await req('/api/team/requests/on-behalf',
    {kind:'work_mode',employeeId:empB.id,from:futureB,to:futureB,mode:'WFH',reason:'Not a manager'}, empCookie)).status,403);
  assert.equal((await req('/api/leave/calendar',{weeklyOffDays:[]},admin,'PUT')).status,204);
  const leaveRequest=await req('/api/team/requests/on-behalf',
    {kind:'leave',employeeId:empB.id,from:'2098-01-10',to:'2098-01-10',reason:'Family appointment'},mgrCookie);
  assert.equal(leaveRequest.status,201);
  const leaveId=(await leaveRequest.json()).id;
  assert.equal((await req(`/api/team/leave/${leaveId}/decision`,{decision:'Approved',reason:'Review'},mgrCookie)).status,403);
  const draft=(await (await req('/api/payroll/drafts',{period:'2098-02'},admin)).json()).id;
  await db.query('INSERT INTO payroll_reconciliation(draft_id,company_id,state,changed_at,changed_by) VALUES(?,?,?,?,?)',[draft,companyId,'Closing',now,admin]);
  for(const kind of ['leave','work_mode']){
    const locked=await req('/api/team/requests/on-behalf',
      {kind,employeeId:empB.id,from:'2098-01-31',to:'2098-02-01',reason:'Cross-period request',...(kind==='work_mode'?{mode:'WFH'}:{})},mgrCookie);
    assert.equal(locked.status,409);
  }
  await db.query("UPDATE payroll_reconciliation SET state='Sealed' WHERE draft_id=?",[draft]);
  const sealed=await req('/api/team/requests/on-behalf',
    {kind:'work_mode',employeeId:empB.id,from:'2098-01-31',to:'2098-02-01',mode:'WFH',reason:'Sealed request'},mgrCookie);
  assert.equal(sealed.status,409);
  assert.equal((await req('/api/team/requests/on-behalf',
    {kind:'regularization',employeeId:empB.id,from:futureA,to:futureA,reason:'Not yet available'},mgrCookie)).status,400);

  // 4. Origin allowlist, reverse-proxy CSRF protection, and branding RBAC checks
  const mgrBrandForbidden = await req(
    '/api/org/settings/branding',
    { logoDataUrl: TINY_PNG_DATA_URL, whiteLabel: false },
    mgrCookie,
    'PUT'
  );
  assert.equal(mgrBrandForbidden.status, 403);

  const evilOriginRes = await fetch(base + '/api/org/settings/branding', {
    method: 'PUT',
    headers: {
      origin: 'https://evil.example.invalid',
      'sec-fetch-site': 'cross-site',
      'content-type': 'application/json',
      cookie: admin,
    },
    body: JSON.stringify({ logoDataUrl: TINY_PNG_DATA_URL, whiteLabel: false }),
  });
  assert.equal(evilOriginRes.status, 403);

  const forwardedSameOriginRes = await fetch(base + '/api/org/settings/branding', {
    method: 'PUT',
    headers: {
      origin: 'https://tenant-preview.example.com',
      'x-forwarded-host': 'tenant-preview.example.com',
      'sec-fetch-site': 'same-origin',
      'content-type': 'application/json',
      cookie: admin,
    },
    body: JSON.stringify({ logoDataUrl: TINY_PNG_DATA_URL, whiteLabel: false }),
  });
  // Client-supplied forwarded hosts are not trusted without an explicit proxy configuration.
  assert.equal(forwardedSameOriginRes.status, 403);
  const httpLogin = await req('/api/login', { username: 'st-admin', password });
  assert.equal(httpLogin.status, 200);
  const httpCookie = httpLogin.headers.get('set-cookie') || '';
  assert.match(httpCookie, /SameSite=Lax/i);
  assert.doesNotMatch(httpCookie, /;\s*Secure/i);

  // Unauthenticated logout still clears cookie cleanly (204)
  const staleLogout = await fetch(base + '/api/logout', {
    method: 'POST',
    headers: {
      origin: base,
      'sec-fetch-site': 'same-origin',
    },
  });
  assert.equal(staleLogout.status, 204);
  assert.match(staleLogout.headers.get('set-cookie') || '', /inattend_session=;/);

  // Production mode does not allow localhost origins by default
  const prevNodeEnv = process.env.NODE_ENV;
  process.env.NODE_ENV = 'production';
  const prodApp = createApp(db, { setupKey: '0123456789abcdef0123456789abcdef', previewData: false }).listen(0);
  try {
    const prodBase = `http://127.0.0.1:${prodApp.address().port}`;
    const prodLocalhostOrigin = await fetch(prodBase + '/api/login', {
      method: 'POST',
      headers: {
        origin: 'http://localhost:5173',
        'content-type': 'application/json',
      },
      body: JSON.stringify({ username: 'st-admin', password }),
    });
    assert.equal(prodLocalhostOrigin.status, 403);
  } finally {
    process.env.NODE_ENV = prevNodeEnv;
    await new Promise(r => prodApp.close(r));
  }
});

test('UI components match unified dashboard, pulse card, sign-in brand sizing, and streamlined heatmap toolbar', () => {
  const authSrc = readFileSync(new URL('../src/features/Auth.tsx', import.meta.url), 'utf8');
  const mgrSrc = readFileSync(new URL('../src/dashboards/ManagerDashboard.tsx', import.meta.url), 'utf8');
  const mySrc = readFileSync(new URL('../src/dashboards/MyDashboard.tsx', import.meta.url), 'utf8');
  const hmSrc = readFileSync(new URL('../src/features/ExtendedTeamHeatmap.tsx', import.meta.url), 'utf8');
  const toolbarSrc = readFileSync(new URL('../src/features/heatmap/HeatmapToolbar.tsx', import.meta.url), 'utf8');

  // Sign-In placement & sizing
  assert.match(authSrc, /<InAttendLogo\s+variant="full-dark"\s+size=\{260\}/);
  assert.match(authSrc, /className="auth-hero-co-pill"/);
  assert.match(authSrc, /Use your work account to continue/);
  assert.doesNotMatch(authSrc, /className="auth-co-slot"/);
  assert.match(authSrc, /className="auth-hero-line2"/);
  assert.match(authSrc, /Sign in to inAttend/);

  // Unified Team Dashboard & My Workspace hero + Upcoming timeline
  assert.match(mgrSrc, /upcoming-timeline mgr-upcoming-timeline/);
  assert.match(mgrSrc, /is-company-holiday/);
  assert.match(mySrc, /welcome-hero-lead/);
  assert.doesNotMatch(mySrc, /<CompanyBrandMark/);
  assert.doesNotMatch(mgrSrc, /<CompanyBrandMark/);

  // Unified 7-Day Pulse & streamlined Extended Heatmap header + toolbar
  assert.match(hmSrc, /hm-embedded-head/);
  assert.doesNotMatch(hmSrc, /48-Emp Enterprise Tree/);
  assert.match(hmSrc, /Compact 7-Day View/);
  assert.doesNotMatch(toolbarSrc, /All Lines \(L1–L3\+\)/);
  assert.match(toolbarSrc, /'All Lines'/);
  assert.match(toolbarSrc, /hm-exceptions-pill/);
});

