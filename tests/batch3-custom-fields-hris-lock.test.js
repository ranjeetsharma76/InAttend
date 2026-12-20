import test from 'node:test';
import assert from 'node:assert/strict';
import { BUILTIN_MAPPING_PROFILES } from '../shared/imports/canonicalTemplates.js';
import { setupBatch3Env } from './helpers/batch3TestEnv.js';

test('Custom fields CRUD, optimistic locking, Manager Workspace stripping, and audited PII reveal', async t => {
  const { db, req, adminCookie, managerCookie, companyId, empId } = await setupBatch3Env(t);

  // Configure cf_01 as HR-only masked SELECT + Heatmap filter + Exportable
  const put1 = await req('/api/custom-fields/cf_01', 'PUT', {
    label: 'Security Clearance',
    dataType: 'SELECT',
    selectOptions: ['L1', 'L2', 'TopSecret'],
    isEnabled: true,
    isRequired: true,
    showInHeatmapFilter: true,
    showInManagerWorkspace: false,
    isSensitiveMasked: true,
    includeInExport: true,
  }, adminCookie);
  assert.equal(put1.status, 200);
  const cf1 = await put1.json();
  assert.equal(cf1.rowVersion, 1);

  // Optimistic lock mismatch on stale rowVersion -> 409 VERSION_CONFLICT
  await req('/api/custom-fields/cf_01', 'PUT', { ...cf1, label: 'Security Tier', rowVersion: 1 }, adminCookie);
  const conflict = await req('/api/custom-fields/cf_01', 'PUT', { ...cf1, label: 'Stale Write', rowVersion: 1 }, adminCookie);
  assert.equal(conflict.status, 409);
  assert.equal((await conflict.json()).code, 'VERSION_CONFLICT');

  // Enable cf_02 visible in Manager Workspace (unmasked NUMBER)
  const put2 = await req('/api/custom-fields/cf_02', 'PUT', {
    label: 'Desk Extension',
    dataType: 'NUMBER',
    isEnabled: true,
    showInHeatmapFilter: true,
    showInManagerWorkspace: true,
    isSensitiveMasked: false,
    includeInExport: true,
  }, adminCookie);
  assert.equal(put2.status, 200);

  // Invalid SELECT option rejected
  const badPatch = await req(`/api/employees/${empId}/custom-fields`, 'PATCH', {
    values: { cf_01: 'INVALID_OPT', cf_02: 404 },
  }, adminCookie);
  assert.equal(badPatch.status, 400);

  const okPatch = await req(`/api/employees/${empId}/custom-fields`, 'PATCH', {
    values: { cf_01: 'TopSecret', cf_02: '4205' },
  }, adminCookie);
  assert.equal(okPatch.status, 200);

  // HR sees both fields, cf_01 masked by default
  const hr360 = await (await req(`/api/employees/${empId}/profile-360`, 'GET', undefined, adminCookie)).json();
  assert.equal(hr360.customFields.length, 2);
  const hrCf1 = hr360.customFields.find(f => f.slotKey === 'cf_01');
  assert.equal(hrCf1.isMasked, true);
  assert.notEqual(hrCf1.value, 'TopSecret');

  // Reveal logs custom_field.pii_revealed audit and returns plaintext
  const reveal = await req(`/api/employees/${empId}/custom-fields/reveal`, 'POST', { slotKey: 'cf_01', reason: 'Audit check' }, adminCookie);
  assert.equal(reveal.status, 200);
  assert.equal((await reveal.json()).value, 'TopSecret');
  const audits = await db.query("SELECT action FROM audit_events WHERE company_id=? AND action='custom_field.pii_revealed'", [companyId]);
  assert.equal(audits.length, 1);

  // Manager Workspace strictly strips cf_01 across custom-fields, profile-360, heatmap, and heatmap export
  const mgrDefs = await (await req('/api/custom-fields?workspace=manager', 'GET', undefined, managerCookie)).json();
  assert.deepEqual(mgrDefs.slots.map(s => s.slotKey), ['cf_02']);

  const mgr360 = await (await req(`/api/employees/${empId}/profile-360?workspace=manager`, 'GET', undefined, managerCookie)).json();
  assert.deepEqual(mgr360.customFields.map(f => f.slotKey), ['cf_02']);

  const mgrHm = await (await req('/api/heatmap/attendance?workspace=manager&scope=direct', 'GET', undefined, managerCookie)).json();
  assert.deepEqual(mgrHm.filters.customFields.map(f => f.slotKey), ['cf_02']);

  const mgrCsv = await (await req('/api/heatmap/export.csv?workspace=manager&scope=direct', 'GET', undefined, managerCookie)).text();
  assert.ok(mgrCsv.includes('Desk Extension'));
  assert.ok(!mgrCsv.includes('Security Tier'));
});

test('SuccessFactors 28-col two-pass mapper, watermarks, DateOfExit, and Read-Only HRIS Master Lock', async t => {
  const { db, req, adminCookie, companyId, siteId } = await setupBatch3Env(t);
  const sfProfile = BUILTIN_MAPPING_PROFILES.find(p => p.id === 'builtin:sf_28');
  assert.ok(sfProfile);

  const sfCsv = [
    'SFID,EmployeeCode,EmployeeName,EmployeeEmail,PhoneNumber,BaseLocation,WorkLocation,EmployeeDepartment,EmployeeDesignation,JoiningDate,EmployeeStatus,DateOfExit,TeamManagerEmail,LocalManagerEmail,PRManagerEmail,MatrixManagerEmail,LastModifiedDate,LastModifiedDatePR,LastModifiedDateMatrix,MedicalCheckupLimit',
    'SF900,SF-900,Asha Kapoor,asha.kapoor@acme.test,+919800000001,BLR,BLR,Engineering,Staff Engineer,2025-01-10,Active,,priya.nair@acme.test,rohan.das@acme.test,missing.mgr@acme.test,priya.nair@acme.test;rohan.das@acme.test,2026-01-15T10:00:00Z,2026-01-15T10:00:00Z,2026-01-15T10:00:00Z,50000',
    'SF901,SF-901,Future Exit,future.exit@acme.test,+919800000002,BLR,BLR,Engineering,Engineer,2025-02-01,Active,2099-12-31,priya.nair@acme.test,,,,2026-01-15T10:00:00Z,,,25000',
  ].join('\n');

  const commit1 = await req('/api/imports/mapper/commit', 'POST', {
    datasetType: 'EMPLOYEES',
    importMode: 'LIVE',
    sourceSystem: 'SUCCESSFACTORS',
    fileName: 'sf-sync-1.csv',
    csvText: sfCsv,
    dateFormat: 'YYYY-MM-DD',
    mapping: sfProfile.mapping,
    auditNote: 'Initial SF 28-col master sync',
  }, adminCookie, { 'Idempotency-Key': 'sf-sync-1' });
  assert.equal(commit1.status, 201);
  const c1Json = await commit1.json();
  assert.equal(c1Json.createdCount, 2);
  // Missing PR manager email queued in DLQ without blocking employee upsert
  assert.equal(c1Json.dlqCount, 1);
  assert.equal(c1Json.dlq[0].errorCode, 'MANAGER_EMAIL_NOT_FOUND');

  // Verify Asha relationships & future DateOfExit keeping Future Exit active
  const asha = (await db.query("SELECT id, external_source FROM employees WHERE company_id=? AND email='asha.kapoor@acme.test'", [companyId]))[0];
  assert.equal(asha.external_source, 'SUCCESSFACTORS');
  const rels = await (await req(`/api/employees/${asha.id}/relationships`, 'GET', undefined, adminCookie)).json();
  assert.ok(rels.some(r => r.relationship_type === 'PRIMARY'));
  assert.ok(rels.some(r => r.relationship_type === 'LOCAL_SITE'));
  assert.equal(rels.filter(r => r.relationship_type === 'MATRIX').length, 2);

  const futureEmp = (await db.query("SELECT status FROM employees WHERE company_id=? AND email='future.exit@acme.test'", [companyId]))[0];
  assert.equal(futureEmp.status, 'Active');

  // Read-Only HRIS Master Lock: identity/placement blocked with 403 FIELD_MASTERED_EXTERNALLY, local attendance fields allowed
  const lockEdit = await req(`/api/employees/${asha.id}`, 'PATCH', { firstName: 'Hack' }, adminCookie);
  assert.equal(lockEdit.status, 403);
  const lockPlacement = await req(`/api/employees/${asha.id}/placement`, 'PATCH', { siteId, managerEmployeeId: null }, adminCookie);
  assert.equal(lockPlacement.status, 403);

  const localEdit = await req(`/api/employees/${asha.id}`, 'PATCH', { workModeDefault: 'Hybrid', biometricCode: 'BIO-900' }, adminCookie);
  assert.equal(localEdit.status, 204);

  // Delta watermark re-import with unchanged timestamps skips both rows
  const sfPreviewDelta = await req('/api/imports/mapper/preview', 'POST', {
    datasetType: 'EMPLOYEES',
    importMode: 'LIVE',
    sourceSystem: 'SUCCESSFACTORS',
    csvText: sfCsv,
    dateFormat: 'YYYY-MM-DD',
    mapping: sfProfile.mapping,
  }, adminCookie);
  assert.equal(sfPreviewDelta.status, 200);
  const deltaJson = await sfPreviewDelta.json();
  assert.equal(deltaJson.skippedCount, 2);
});
