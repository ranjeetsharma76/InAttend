import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {orgAdminPrincipalMigration} from '../server/modules/integrations/orgAdminPrincipalMigration.js';
import {orgIntegrationArchiveMigration} from '../server/modules/integrations/orgIntegrationArchiveMigration.js';
import {orgArchiveLockMigration} from '../server/modules/integrations/orgArchiveLockMigration.js';
import {orgArchiveSessionMigration} from '../server/modules/integrations/orgArchiveSessionMigration.js';
import {orgAdminProvisionMigration} from '../server/modules/integrations/orgAdminProvisionMigration.js';
import {orgAdminSidMigration} from '../server/modules/integrations/orgAdminSidMigration.js';
import {orgLoginStatusMigration} from '../server/modules/integrations/orgLoginStatusMigration.js';
import {buildMssqlGrantsSql} from '../scripts/generate-mssql-grants.mjs';

test('organization identity and archive migrations remain additive and ungranted',async()=>{
 const identity=await readFile(new URL('../migrations/mssql/0118_org_admin_principal_boundary.sql',import.meta.url),'utf8');
 const archive=await readFile(new URL('../migrations/mssql/0119_org_integration_archive.sql',import.meta.url),'utf8');
 assert.equal(orgAdminPrincipalMigration.version,118);assert.equal(orgIntegrationArchiveMigration.version,119);
 assert.match(identity,/DENY SELECT,INSERT,UPDATE,DELETE ON dbo\.inattend_org_admin_principals TO public/i);
 assert.match(identity,/a\.principal_name=USER_NAME\(\)/i);
 assert.match(archive,/inattend_org_admin_authorized\(@tenant,@actor\)/i);
 assert.match(archive,/REVOKE EXECUTE ON OBJECT::dbo\.inattend_org_integration_archive FROM public/i);
 assert.match(archive,/INSTEAD OF UPDATE, DELETE/i);
 const grants=buildMssqlGrantsSql({bootPrincipal:'boot',runPrincipal:'run'}).replace(/--.*$/gm,'');
 assert.doesNotMatch(grants,/GRANT\s+(?:SELECT|EXECUTE).*inattend_org_(?:admin_authorized|integration_archive)/i);
});

test('session and provisioning boundaries stay staged without automatic access',async()=>{
 const lock=await readFile(new URL('../migrations/mssql/0120_org_archive_revocation_lock.sql',import.meta.url),'utf8');
 const session=await readFile(new URL('../migrations/mssql/0121_org_archive_session_lock.sql',import.meta.url),'utf8');
 const provision=await readFile(new URL('../migrations/mssql/0122_org_admin_provisioning.sql',import.meta.url),'utf8');
 assert.deepEqual([orgArchiveLockMigration.version,orgArchiveSessionMigration.version,orgAdminProvisionMigration.version],[120,121,122]);
 assert.match(lock,/UPDLOCK,HOLDLOCK/i);assert.match(session,/UPDLOCK,HOLDLOCK/i);
 assert.match(provision,/ISNULL\(IS_MEMBER\(N''inattend_org_provisioners''\),0\)<>1/i);
 assert.match(provision,/Cannot revoke the last organization administrator/i);
 assert.match(provision,/REVOKE EXECUTE ON OBJECT::dbo\.inattend_provision_org_admin FROM public/i);
 assert.doesNotMatch(provision,/ALTER ROLE inattend_org_provisioners ADD MEMBER/i);
});

test('database identity requires a bound SID and does not grant the binding procedure',async()=>{
 const sql=await readFile(new URL('../migrations/mssql/0123_org_admin_sid_binding.sql',import.meta.url),'utf8');
 assert.equal(orgAdminSidMigration.version,123);
 assert.match(sql,/a\.principal_sid=SUSER_SID\(\)/i);
 assert.match(sql,/p\.principal_sid=SUSER_SID\(p\.principal_name\)/i);
 assert.match(sql,/REVOKE EXECUTE ON OBJECT::dbo\.inattend_bind_org_admin_sid FROM public/i);
 assert.doesNotMatch(sql,/GRANT EXECUTE ON OBJECT::dbo\.inattend_bind_org_admin_sid/i);
});

test('SQL Server demo setup retains valid UUID generation',async()=>{
 const sql=await readFile(new URL('../scripts/mssql/install-demo.mjs',import.meta.url),'utf8');
 assert.doesNotMatch(sql,/\b\d+ID\(\)/i);
 assert.match(sql,/site_time_zones[^\n]+VALUES\(NEWID\(\)/i);
});

test('SQL login status checks require enabled and visible principals without automatic server grants',async()=>{
 const sql=await readFile(new URL('../migrations/mssql/0124_org_login_status.sql',import.meta.url),'utf8');
 assert.equal(orgLoginStatusMigration.version,124);
 assert.match(sql,/sl\.is_disabled=0/i);
 assert.match(sql,/Verified enabled SQL login required/i);
 assert.doesNotMatch(sql,/GRANT VIEW DEFINITION ON LOGIN/i);
 assert.doesNotMatch(sql,/CREATE LOGIN/i);
});
