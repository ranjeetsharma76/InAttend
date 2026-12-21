import test from 'node:test';
import assert from 'node:assert/strict';
import { validateSingleOrgConfig } from '../server/mssql-single-org-config.js';

const ORG = '11111111-1111-4111-8111-111111111111';
const CO1 = '22222222-2222-4222-8222-222222222222';
const CO2 = '33333333-3333-4333-8333-333333333333';

function base() {
  return {
    configuration: {
      organizationId: ORG,
      flagStorage: 'organization_v1',
      entries: [
        {
          companyId: CO1,
          serverName: 'SQL01',
          database: 'inattend_org',
          databaseId: 7,
          runtime: { server: 'sql01.local', port: 1433, database: 'inattend_org', user: 'run_co1', passwordEnv: 'INATTEND_SQL_SECRET_RUN1', options: { encrypt: true, trustServerCertificate: false } },
          bootstrap: { server: 'sql01.local', port: 1433, database: 'inattend_org', user: 'boot_co1', passwordEnv: 'INATTEND_SQL_SECRET_BOOT1', options: { encrypt: true, trustServerCertificate: false } },
        },
        {
          companyId: CO2,
          serverName: 'SQL01',
          database: 'inattend_org',
          databaseId: 7,
          runtime: { server: 'sql01.local', port: 1433, database: 'inattend_org', user: 'run_co2', passwordEnv: 'INATTEND_SQL_SECRET_RUN2', options: { encrypt: true, trustServerCertificate: false } },
          bootstrap: { server: 'sql01.local', port: 1433, database: 'inattend_org', user: 'boot_co2', passwordEnv: 'INATTEND_SQL_SECRET_BOOT2', options: { encrypt: true, trustServerCertificate: false } },
        },
      ],
    },
    audit: { server: 'sql01.local', port: 1433, database: 'inattend_org', user: 'audit_ro', passwordEnv: 'INATTEND_SQL_SECRET_AUDIT', options: { encrypt: true, trustServerCertificate: false } },
    env: {
      INATTEND_SQL_SECRET_RUN1: 'pw-run-1',
      INATTEND_SQL_SECRET_BOOT1: 'pw-boot-1',
      INATTEND_SQL_SECRET_RUN2: 'pw-run-2',
      INATTEND_SQL_SECRET_BOOT2: 'pw-boot-2',
      INATTEND_SQL_SECRET_AUDIT: 'pw-audit',
    },
    auditEvidence: { metadataVerified: true, schemaVerified: true, rlsAbsent: true, oneOrganization: true, validCompanies: true, validMemberships: true, companyCount: 2 },
  };
}

test('valid single-org config passes code validation while approved stays false', () => {
  const res = validateSingleOrgConfig(base());
  assert.equal(res.valid, true);
  assert.equal(res.approved, false);
  assert.equal(res.companyCount, 2);
  assert.equal(res.identityCount, 5);
  assert.deepEqual(res.problems, []);
});

test('single-org config rejects insecure TLS, reused logins, reused secrets, embedded password, wrong companyCount, and missing evidence', () => {
  const badTls = base();
  badTls.configuration.entries[0].runtime.options.trustServerCertificate = true;
  assert.equal(validateSingleOrgConfig(badTls).valid, false);

  const reusedLogin = base();
  reusedLogin.configuration.entries[1].runtime.user = 'run_co1';
  assert.ok(validateSingleOrgConfig(reusedLogin).problems.some(p => /Reused SQL login/.test(p)));

  const reusedSecret = base();
  reusedSecret.env.INATTEND_SQL_SECRET_RUN2 = 'pw-run-1';
  assert.equal(validateSingleOrgConfig(reusedSecret).valid, false);

  const embeddedPw = base();
  embeddedPw.audit.password = 'inline';
  assert.equal(validateSingleOrgConfig(embeddedPw).valid, false);

  const wrongCount = base();
  wrongCount.auditEvidence.companyCount = 1;
  assert.ok(validateSingleOrgConfig(wrongCount).problems.some(p => /companyCount/.test(p)));

  const noEvidence = base();
  noEvidence.auditEvidence = null;
  assert.ok(validateSingleOrgConfig(noEvidence).problems.some(p => /auditEvidence/.test(p)));

  const badOrg = base();
  badOrg.configuration.organizationId = 'not-a-uuid';
  assert.equal(validateSingleOrgConfig(badOrg).valid, false);

  const diffDb = base();
  diffDb.configuration.entries[1].database = 'other_db';
  diffDb.configuration.entries[1].runtime.database = 'other_db';
  diffDb.configuration.entries[1].bootstrap.database = 'other_db';
  assert.ok(validateSingleOrgConfig(diffDb).problems.some(p => /one pinned SQL Server database/.test(p)));
});
