import {outcomeVoidMigration} from './modules/attendance/outcomeVoidMigration.js';
import {outcomeConfirmationMigration} from './modules/attendance/outcomeMigration.js';
import {siteWeeklyOffMigration} from './modules/onboarding/siteMigration.js';
import {selfOvertimeMultiplierMigration} from './modules/attendance/selfOvertimeMultiplierMigration.js';
import { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import {sealedTimeMatch} from './sealed-time.js';
import {rosterCancellationMigration} from './modules/onboarding/rosterCancellationMigration.js';
import {rosterIdentityMigration} from './modules/attendance/rosterIdentityMigration.js';
import {crossEngineGuardsMigration,crossEngineSourceMigration,trustedCompanyPrincipalsMigration} from './modules/attendance/crossEngineGuards.js';
import {SUPPORTED_DB_PROVIDERS, translateSqlForProvider} from './db-dialect.js';
import {batch5Migration} from './modules/onboarding/migration.js';
import {verifySchema} from './db-schema-mode.js';
import {companyPreferencesMigration} from './modules/attendance/companyPreferencesMigration.js';
import {trustedTenantMigration} from './modules/attendance/trustedTenantMigration.js';
import {resolveTenantMigration} from './modules/attendance/resolveTenantMigration.js';
import {deviceSignoffGuardsMigration} from './modules/attendance/deviceSignoffGuardsMigration.js';
import {sftpTenantMembersMigration} from './modules/attendance/sftpTenantMembersMigration.js';
import {moduleFlagsV2Migration} from './modules/attendance/moduleFlagsV2Migration.js';
import {flagCheckpointMigration} from './modules/attendance/flagCheckpointMigration.js';
import {setupStateCheckMigration} from './modules/attendance/setupStateCheckMigration.js';
import {flagStagingGrantsMigration} from './modules/attendance/flagStagingGrantsMigration.js';
import {mssqlNullableUniqueMigration} from './modules/attendance/mssqlNullableUniqueMigration.js';
import {externalCodeMappingsIndexesMigration} from './modules/attendance/externalCodeMappingsIndexesMigration.js';
import {auditOperatorProcsMigration} from './modules/attendance/auditOperatorProcsMigration.js';
import {bootstrapCountersMigration} from './modules/attendance/bootstrapCountersMigration.js';
import {bootstrapTriggerHealthMigration} from './modules/attendance/bootstrapTriggerHealthMigration.js';
import {flagOperatorProcsMigration} from './modules/attendance/flagOperatorProcsMigration.js';
import {perfIndexesMigration} from './modules/attendance/perfIndexesMigration.js';
import {sessionRevocationProcsMigration} from './modules/attendance/sessionRevocationProcsMigration.js';
import {preauthReconcileMigration} from './modules/attendance/preauthReconcileMigration.js';
import {tier1AuthDiscoveryMigration} from './modules/attendance/tier1AuthDiscoveryMigration.js';
import {rbacTier5RevokeMigration} from './modules/attendance/rbacTier5RevokeMigration.js';
import {signedRlsSafeZdelMigration} from './modules/attendance/signedRlsSafeZdelMigration.js';
import {sessionRevokeVariantsMigration} from './modules/attendance/sessionRevokeVariantsMigration.js';
import {tier4CfgDeleteMigration} from './modules/attendance/tier4CfgDeleteMigration.js';
import {punchesCoveringIndexMigration} from './modules/attendance/punchesCoveringIndexMigration.js';
import {scopedSessionRevocationMigration} from './modules/attendance/scopedSessionRevocationMigration.js';
import {companyAttestationMigration} from './modules/attendance/companyAttestationMigration.js';
import {companyInventoryEpochMigration} from './modules/attendance/companyInventoryEpochMigration.js';
import {companyInventoryChainV2Migration} from './modules/attendance/companyInventoryChainV2Migration.js';
import {companyInventoryV1TransitionMigration} from './modules/attendance/companyInventoryV1TransitionMigration.js';
import {flagMaintLockProcMigration} from './modules/attendance/flagMaintLockProcMigration.js';
import {flagMaintRwProcsMigration} from './modules/attendance/flagMaintRwProcsMigration.js';
import {flagMaintBoundaryMigration} from './modules/attendance/flagMaintBoundaryMigration.js';
import {flagMaintRollbackV3Migration} from './modules/attendance/flagMaintRollbackV3Migration.js';
import {flagMaintRollbackV4Migration} from './modules/attendance/flagMaintRollbackV4Migration.js';
import {flagRollbackSafetyPauseMigration} from './modules/attendance/flagRollbackSafetyPauseMigration.js';
import {flagMaintRollbackV5Migration} from './modules/attendance/flagMaintRollbackV5Migration.js';
import {flagMaintRollbackV6Migration} from './modules/attendance/flagMaintRollbackV6Migration.js';
import {flagMaintCutoverV7Migration} from './modules/attendance/flagMaintCutoverV7Migration.js';
import {flagOperatorV8Migration} from './modules/attendance/flagOperatorV8Migration.js';
import {flagCutoverV9Migration} from './modules/attendance/flagCutoverV9Migration.js';
import {leaveRequestSealedGuardsMigration} from './modules/attendance/leaveRequestSealedGuardsMigration.js';
import {scopedPasswordResetMigration} from './modules/attendance/scopedPasswordResetMigration.js';
import {scopedOffboardingCleanupMigration} from './modules/attendance/scopedOffboardingCleanupMigration.js';
import {singleOrgModuleFlagsMigration} from './modules/flags/singleOrgModuleFlagsMigration.js';
import {scopedLegacyCleanupMigration} from './modules/attendance/scopedLegacyCleanupMigration.js';
import {orgAdminPrincipalMigration} from './modules/integrations/orgAdminPrincipalMigration.js';
import {orgIntegrationArchiveMigration} from './modules/integrations/orgIntegrationArchiveMigration.js';
import {orgArchiveLockMigration} from './modules/integrations/orgArchiveLockMigration.js';
import {orgArchiveSessionMigration} from './modules/integrations/orgArchiveSessionMigration.js';
import {orgAdminProvisionMigration} from './modules/integrations/orgAdminProvisionMigration.js';
import {orgAdminSidMigration} from './modules/integrations/orgAdminSidMigration.js';
import {orgLoginStatusMigration} from './modules/integrations/orgLoginStatusMigration.js';
import {auditEventsImmutableMigration} from './modules/integrations/auditEventsImmutableMigration.js';
import {companyMappingReadMigration} from './modules/integrations/companyMappingReadMigration.js';
import {companyMappingFilteredReadMigration} from './modules/integrations/companyMappingFilteredReadMigration.js';
import {companyMappingOperationsMigration} from './modules/integrations/companyMappingOperationsMigration.js';
import {companyUnmappedCandidatesMigration} from './modules/integrations/companyUnmappedCandidatesMigration.js';
import {personMappingWriteMigration} from './modules/integrations/personMappingWriteMigration.js';
import {companyIntegrationHistoryMigration} from './modules/integrations/companyIntegrationHistoryMigration.js';
import {companyDlqReadMigration} from './modules/integrations/companyDlqReadMigration.js';
import {companyIntegrationConnectionsMigration} from './modules/integrations/companyIntegrationConnectionsMigration.js';
import {companyDlqAndExportOpsMigration} from './modules/integrations/companyDlqAndExportOpsMigration.js';
import {companySyncAndExportMigration} from './modules/integrations/companySyncAndExportMigration.js';
import {singleIdentityTenantMigration} from './modules/integrations/singleIdentityTenantMigration.js';
import {singleIdentityCompanyEnrollmentMigration} from './modules/onboarding/singleIdentityCompanyEnrollmentMigration.js';
import {singleIdentityRoleRevocationMigration} from './modules/onboarding/singleIdentityRoleRevocationMigration.js';
import {singleIdentityOffboardingMigration} from './modules/onboarding/singleIdentityOffboardingMigration.js';
import {singleIdentitySessionPruningMigration} from './modules/onboarding/singleIdentitySessionPruningMigration.js';
import {singleIdentityManagerRevocationMigration} from './modules/onboarding/singleIdentityManagerRevocationMigration.js';

const statements = [
  'CREATE TABLE IF NOT EXISTS setup_lock (id VARCHAR(16) PRIMARY KEY)',
  'CREATE TABLE IF NOT EXISTS companies (id VARCHAR(64) PRIMARY KEY, name VARCHAR(160) NOT NULL, created_at VARCHAR(40) NOT NULL)',
  'CREATE TABLE IF NOT EXISTS users (id VARCHAR(64) PRIMARY KEY, company_id VARCHAR(64) NOT NULL, username VARCHAR(100) NOT NULL UNIQUE, display_name VARCHAR(150) NOT NULL, password_hash VARCHAR(300) NOT NULL, role VARCHAR(32) NOT NULL, FOREIGN KEY (company_id) REFERENCES companies(id))',
  'CREATE TABLE IF NOT EXISTS sessions (token_hash VARCHAR(64) PRIMARY KEY, user_id VARCHAR(64) NOT NULL, expires_at VARCHAR(40) NOT NULL, FOREIGN KEY (user_id) REFERENCES users(id))',
  'CREATE TABLE IF NOT EXISTS employees (id VARCHAR(64) PRIMARY KEY, company_id VARCHAR(64) NOT NULL, employee_number VARCHAR(64) NOT NULL, display_name VARCHAR(150) NOT NULL, email VARCHAR(190) NOT NULL, status VARCHAR(20) NOT NULL, created_at VARCHAR(40) NOT NULL, UNIQUE (company_id, employee_number), FOREIGN KEY (company_id) REFERENCES companies(id))',
  'CREATE TABLE IF NOT EXISTS employee_accounts (user_id VARCHAR(64) PRIMARY KEY, company_id VARCHAR(64) NOT NULL, employee_id VARCHAR(64) NOT NULL UNIQUE, FOREIGN KEY (user_id) REFERENCES users(id), FOREIGN KEY (employee_id) REFERENCES employees(id), FOREIGN KEY (company_id) REFERENCES companies(id))',
  'CREATE TABLE IF NOT EXISTS user_role_grants (user_id VARCHAR(64) NOT NULL, company_id VARCHAR(64) NOT NULL, role VARCHAR(32) NOT NULL, PRIMARY KEY (user_id,role), FOREIGN KEY (user_id) REFERENCES users(id), FOREIGN KEY (company_id) REFERENCES companies(id))',
  'CREATE TABLE IF NOT EXISTS optional_holidays (id VARCHAR(64) PRIMARY KEY, company_id VARCHAR(64) NOT NULL, holiday_date VARCHAR(10) NOT NULL, name VARCHAR(150) NOT NULL, category VARCHAR(16) NOT NULL, UNIQUE(company_id,holiday_date,name), FOREIGN KEY(company_id) REFERENCES companies(id))',
  'CREATE TABLE IF NOT EXISTS holiday_requests (id VARCHAR(64) PRIMARY KEY, company_id VARCHAR(64) NOT NULL, employee_id VARCHAR(64) NOT NULL, holiday_id VARCHAR(64) NOT NULL, status VARCHAR(16) NOT NULL, submitted_by VARCHAR(64) NOT NULL, submitted_at VARCHAR(40) NOT NULL, decided_by VARCHAR(64), decided_at VARCHAR(40), decision_reason VARCHAR(500), UNIQUE(employee_id,holiday_id), FOREIGN KEY(employee_id) REFERENCES employees(id), FOREIGN KEY(holiday_id) REFERENCES optional_holidays(id), FOREIGN KEY(company_id) REFERENCES companies(id))',
  'CREATE TABLE IF NOT EXISTS leave_balances (employee_id VARCHAR(64) PRIMARY KEY, company_id VARCHAR(64) NOT NULL, days INTEGER NOT NULL, FOREIGN KEY(employee_id) REFERENCES employees(id), FOREIGN KEY(company_id) REFERENCES companies(id))',
  'CREATE TABLE IF NOT EXISTS leave_balance_entries (id VARCHAR(64) PRIMARY KEY, company_id VARCHAR(64) NOT NULL, employee_id VARCHAR(64) NOT NULL, request_id VARCHAR(64) UNIQUE, days INTEGER NOT NULL, reason VARCHAR(500) NOT NULL, created_at VARCHAR(40) NOT NULL, actor_id VARCHAR(64) NOT NULL, FOREIGN KEY(employee_id) REFERENCES employees(id), FOREIGN KEY(company_id) REFERENCES companies(id))',
  'CREATE TABLE IF NOT EXISTS reporting_lines (employee_id VARCHAR(64) PRIMARY KEY, company_id VARCHAR(64) NOT NULL, manager_employee_id VARCHAR(64) NOT NULL, FOREIGN KEY (employee_id) REFERENCES employees(id), FOREIGN KEY (manager_employee_id) REFERENCES employees(id), FOREIGN KEY (company_id) REFERENCES companies(id))',
  'CREATE TABLE IF NOT EXISTS punches (id VARCHAR(64) PRIMARY KEY, company_id VARCHAR(64) NOT NULL, employee_id VARCHAR(64) NOT NULL, occurred_at VARCHAR(40) NOT NULL, direction VARCHAR(8) NOT NULL, source VARCHAR(30) NOT NULL, created_at VARCHAR(40) NOT NULL, FOREIGN KEY (company_id) REFERENCES companies(id), FOREIGN KEY (employee_id) REFERENCES employees(id))',
  'CREATE TABLE IF NOT EXISTS devices (id VARCHAR(64) PRIMARY KEY, company_id VARCHAR(64) NOT NULL, code VARCHAR(64) NOT NULL, name VARCHAR(150) NOT NULL, vendor VARCHAR(100) NOT NULL, created_at VARCHAR(40) NOT NULL, UNIQUE (company_id, code), FOREIGN KEY (company_id) REFERENCES companies(id))',
  'CREATE TABLE IF NOT EXISTS device_credentials (device_id VARCHAR(64) PRIMARY KEY, company_id VARCHAR(64) NOT NULL, token_hash VARCHAR(64) NOT NULL UNIQUE, created_at VARCHAR(40) NOT NULL, FOREIGN KEY (device_id) REFERENCES devices(id), FOREIGN KEY (company_id) REFERENCES companies(id))',
  'CREATE TABLE IF NOT EXISTS device_employee_mappings (device_id VARCHAR(64) NOT NULL, company_id VARCHAR(64) NOT NULL, device_employee_code VARCHAR(128) NOT NULL, employee_id VARCHAR(64) NOT NULL, PRIMARY KEY(device_id,device_employee_code), FOREIGN KEY(device_id) REFERENCES devices(id), FOREIGN KEY(employee_id) REFERENCES employees(id), FOREIGN KEY(company_id) REFERENCES companies(id))',
  'CREATE TABLE IF NOT EXISTS device_events (id VARCHAR(64) PRIMARY KEY, company_id VARCHAR(64) NOT NULL, device_id VARCHAR(64) NOT NULL, external_id VARCHAR(128) NOT NULL, employee_id VARCHAR(64) NOT NULL, occurred_at VARCHAR(40) NOT NULL, direction VARCHAR(8) NOT NULL, punch_id VARCHAR(64) NOT NULL, UNIQUE (device_id, external_id), FOREIGN KEY (device_id) REFERENCES devices(id), FOREIGN KEY (punch_id) REFERENCES punches(id))',
  'CREATE TABLE IF NOT EXISTS leave_calendars (company_id VARCHAR(64) PRIMARY KEY, weekly_off_days VARCHAR(20) NOT NULL, FOREIGN KEY (company_id) REFERENCES companies(id))',
  'CREATE TABLE IF NOT EXISTS leave_holidays (id VARCHAR(64) PRIMARY KEY, company_id VARCHAR(64) NOT NULL, holiday_date VARCHAR(10) NOT NULL, name VARCHAR(150) NOT NULL, UNIQUE (company_id, holiday_date), FOREIGN KEY (company_id) REFERENCES companies(id))',
  'CREATE TABLE IF NOT EXISTS leave_requests (id VARCHAR(64) PRIMARY KEY, company_id VARCHAR(64) NOT NULL, employee_id VARCHAR(64) NOT NULL, start_date VARCHAR(10) NOT NULL, end_date VARCHAR(10) NOT NULL, leave_days INTEGER NOT NULL, reason VARCHAR(500) NOT NULL, calendar_snapshot TEXT NOT NULL, status VARCHAR(20) NOT NULL, submitted_by VARCHAR(64) NOT NULL, submitted_at VARCHAR(40) NOT NULL, decided_by VARCHAR(64), decided_at VARCHAR(40), decision_reason VARCHAR(500), FOREIGN KEY (company_id) REFERENCES companies(id), FOREIGN KEY (employee_id) REFERENCES employees(id))',
  'CREATE TABLE IF NOT EXISTS audit_events (id VARCHAR(64) PRIMARY KEY, company_id VARCHAR(64) NOT NULL, actor_id VARCHAR(64) NOT NULL, action VARCHAR(100) NOT NULL, target_id VARCHAR(64) NOT NULL, occurred_at VARCHAR(40) NOT NULL, FOREIGN KEY (company_id) REFERENCES companies(id))'
];

// Versioned, additive migrations. Version 1 is the baseline created by `statements` above.
// Never edit an applied migration; append a new version instead. Destructive changes need explicit approval.
export const migrations = [
  {version:1,name:'baseline',statements:[]},
  {version:2,name:'user_preferences',statements:['CREATE TABLE IF NOT EXISTS user_preferences (user_id VARCHAR(64) NOT NULL, company_id VARCHAR(64) NOT NULL, scope VARCHAR(64) NOT NULL, data TEXT NOT NULL, updated_at VARCHAR(40) NOT NULL, PRIMARY KEY (user_id, scope), FOREIGN KEY (user_id) REFERENCES users(id), FOREIGN KEY (company_id) REFERENCES companies(id))']},
  // Role assignments per company (optionally per site). Replaces the single users.role column for authorization.
  {version:3,name:'role_assignments',statements:[
    'CREATE TABLE IF NOT EXISTS role_assignments (id VARCHAR(64) PRIMARY KEY, user_id VARCHAR(64) NOT NULL, company_id VARCHAR(64) NOT NULL, site_id VARCHAR(64), role VARCHAR(32) NOT NULL, created_at VARCHAR(40) NOT NULL, created_by VARCHAR(64) NOT NULL, UNIQUE (user_id, company_id, role), FOREIGN KEY (user_id) REFERENCES users(id), FOREIGN KEY (company_id) REFERENCES companies(id))'
  ],run:async q=>{
    const now=new Date().toISOString();
    // Existing administrators keep their full access, now expressed as three separable roles.
    for(const u of await q('SELECT id,company_id FROM users WHERE role=?',['admin']))for(const role of ['hr_admin','attendance_admin','system_admin'])await q('INSERT INTO role_assignments(id,user_id,company_id,role,created_at,created_by) VALUES(?,?,?,?,?,?)',[randomUUID(),u.id,u.company_id,role,now,'migration:3']);
    const managers=[...await q('SELECT id AS user_id,company_id FROM users WHERE role=?',['manager']),...await q('SELECT user_id,company_id FROM user_role_grants WHERE role=?',['manager'])];
    const seen=new Set();for(const m of managers){const k=m.user_id+m.company_id;if(seen.has(k))continue;seen.add(k);await q('INSERT INTO role_assignments(id,user_id,company_id,role,created_at,created_by) VALUES(?,?,?,?,?,?)',[randomUUID(),m.user_id,m.company_id,'manager',now,'migration:3'])}
  }},
  // Organization foundation: sites, configurable masters, effective-dated employment and assignments, company settings.
  {version:4,name:'organization_and_employment',statements:[
    'CREATE TABLE IF NOT EXISTS sites (id VARCHAR(64) PRIMARY KEY, company_id VARCHAR(64) NOT NULL, code VARCHAR(32) NOT NULL, name VARCHAR(150) NOT NULL, time_zone VARCHAR(64) NOT NULL, status VARCHAR(16) NOT NULL, created_at VARCHAR(40) NOT NULL, UNIQUE (company_id, code), FOREIGN KEY (company_id) REFERENCES companies(id))',
    'CREATE TABLE IF NOT EXISTS org_masters (id VARCHAR(64) PRIMARY KEY, company_id VARCHAR(64) NOT NULL, kind VARCHAR(32) NOT NULL, code VARCHAR(32) NOT NULL, name VARCHAR(150) NOT NULL, parent_id VARCHAR(64), status VARCHAR(16) NOT NULL, created_at VARCHAR(40) NOT NULL, UNIQUE (company_id, kind, code), FOREIGN KEY (company_id) REFERENCES companies(id))',
    'CREATE TABLE IF NOT EXISTS employments (id VARCHAR(64) PRIMARY KEY, company_id VARCHAR(64) NOT NULL, employee_id VARCHAR(64) NOT NULL, start_date VARCHAR(10) NOT NULL, end_date VARCHAR(10), employment_type_id VARCHAR(64), end_reason VARCHAR(500), created_at VARCHAR(40) NOT NULL, created_by VARCHAR(64) NOT NULL, FOREIGN KEY (employee_id) REFERENCES employees(id), FOREIGN KEY (company_id) REFERENCES companies(id))',
    'CREATE TABLE IF NOT EXISTS employee_assignments (id VARCHAR(64) PRIMARY KEY, company_id VARCHAR(64) NOT NULL, employee_id VARCHAR(64) NOT NULL, employment_id VARCHAR(64) NOT NULL, effective_from VARCHAR(10) NOT NULL, effective_to VARCHAR(10), site_id VARCHAR(64) NOT NULL, department_id VARCHAR(64), designation_id VARCHAR(64), cost_centre_id VARCHAR(64), created_at VARCHAR(40) NOT NULL, created_by VARCHAR(64) NOT NULL, FOREIGN KEY (employee_id) REFERENCES employees(id), FOREIGN KEY (employment_id) REFERENCES employments(id), FOREIGN KEY (site_id) REFERENCES sites(id), FOREIGN KEY (company_id) REFERENCES companies(id))',
    'CREATE INDEX IF NOT EXISTS employee_assignments_lookup ON employee_assignments (company_id, employee_id, effective_from)',
    'CREATE INDEX IF NOT EXISTS punches_company_time ON punches (company_id, occurred_at)',
    'CREATE TABLE IF NOT EXISTS company_settings (company_id VARCHAR(64) PRIMARY KEY, data TEXT NOT NULL, updated_at VARCHAR(40) NOT NULL, updated_by VARCHAR(64) NOT NULL, FOREIGN KEY (company_id) REFERENCES companies(id))'
  ],run:async q=>{
    const now=new Date().toISOString();
    for(const c of await q('SELECT id FROM companies')){
      const existing=await q('SELECT id FROM sites WHERE company_id=?',[c.id]);
      const siteId=existing[0]?.id||randomUUID();
      if(!existing.length)await q('INSERT INTO sites(id,company_id,code,name,time_zone,status,created_at) VALUES(?,?,?,?,?,?,?)',[siteId,c.id,'MAIN','Main site',DEFAULT_TIME_ZONE,'Active',now]);
      for(const e of await q('SELECT id,created_at,status FROM employees WHERE company_id=?',[c.id])){
        if((await q('SELECT id FROM employments WHERE employee_id=?',[e.id])).length)continue;
        const employmentId=randomUUID(),start=String(e.created_at).slice(0,10);
        await q('INSERT INTO employments(id,company_id,employee_id,start_date,created_at,created_by) VALUES(?,?,?,?,?,?)',[employmentId,c.id,e.id,start,now,'migration:4']);
        await q('INSERT INTO employee_assignments(id,company_id,employee_id,employment_id,effective_from,site_id,created_at,created_by) VALUES(?,?,?,?,?,?,?,?)',[randomUUID(),c.id,e.id,employmentId,start,siteId,now,'migration:4']);
      }
    }
  }},
  // Every event a device sends with a valid credential is logged: accepted, held (unmapped), rejected or conflicting.
  {version:5,name:'device_event_log',statements:[
    'CREATE TABLE IF NOT EXISTS device_event_log (id VARCHAR(64) PRIMARY KEY, company_id VARCHAR(64) NOT NULL, device_id VARCHAR(64) NOT NULL, external_id VARCHAR(128), received_at VARCHAR(40) NOT NULL, last_seen_at VARCHAR(40) NOT NULL, occurred_at VARCHAR(40), direction VARCHAR(8), device_employee_code VARCHAR(128), employee_id VARCHAR(64), status VARCHAR(16) NOT NULL, reason VARCHAR(500), punch_id VARCHAR(64), duplicate_count INTEGER NOT NULL DEFAULT 0, conflict_count INTEGER NOT NULL DEFAULT 0, resolved_by VARCHAR(64), resolved_at VARCHAR(40), UNIQUE (device_id, external_id), FOREIGN KEY (device_id) REFERENCES devices(id), FOREIGN KEY (company_id) REFERENCES companies(id))',
    'CREATE INDEX IF NOT EXISTS device_event_log_status ON device_event_log (company_id, status, received_at)'
  ],run:async q=>{
    // Back-fill accepted events that already exist so the log is complete.
    for(const e of await q('SELECT d.company_id,d.device_id,d.external_id,d.occurred_at,d.direction,d.employee_id,d.punch_id,p.created_at FROM device_events d JOIN punches p ON p.id=d.punch_id'))
      await q('INSERT INTO device_event_log(id,company_id,device_id,external_id,received_at,last_seen_at,occurred_at,direction,employee_id,status,punch_id) VALUES(?,?,?,?,?,?,?,?,?,?,?)',[randomUUID(),e.company_id,e.device_id,e.external_id,e.created_at,e.created_at,e.occurred_at,e.direction,e.employee_id,'accepted',e.punch_id]);
  }},
  // Leave types and a running ledger. The old single pool becomes a "General leave" type with its history copied.
  {version:6,name:'leave_types_and_ledger',statements:[
    'CREATE TABLE IF NOT EXISTS leave_types (id VARCHAR(64) PRIMARY KEY, company_id VARCHAR(64) NOT NULL, code VARCHAR(16) NOT NULL, name VARCHAR(100) NOT NULL, paid INTEGER NOT NULL, tracks_balance INTEGER NOT NULL, annual_entitlement DECIMAL(7,2), accrual VARCHAR(16) NOT NULL, carry_forward_max DECIMAL(7,2), status VARCHAR(16) NOT NULL, created_at VARCHAR(40) NOT NULL, UNIQUE (company_id, code), FOREIGN KEY (company_id) REFERENCES companies(id))',
    'CREATE TABLE IF NOT EXISTS leave_ledger (id VARCHAR(64) PRIMARY KEY, company_id VARCHAR(64) NOT NULL, employee_id VARCHAR(64) NOT NULL, leave_type_id VARCHAR(64) NOT NULL, entry_type VARCHAR(16) NOT NULL, days DECIMAL(7,2) NOT NULL, effective_date VARCHAR(10) NOT NULL, period VARCHAR(16), request_id VARCHAR(64), idempotency_key VARCHAR(160), reason VARCHAR(500) NOT NULL, created_at VARCHAR(40) NOT NULL, actor_id VARCHAR(64) NOT NULL, UNIQUE (company_id, idempotency_key), FOREIGN KEY (employee_id) REFERENCES employees(id), FOREIGN KEY (leave_type_id) REFERENCES leave_types(id), FOREIGN KEY (company_id) REFERENCES companies(id))',
    'CREATE INDEX IF NOT EXISTS leave_ledger_balance ON leave_ledger (company_id, employee_id, leave_type_id)',
    'ALTER TABLE leave_requests ADD COLUMN leave_type_id VARCHAR(64)'
  ],run:async q=>{
    const now=new Date().toISOString();
    for(const c of await q('SELECT DISTINCT company_id FROM leave_balance_entries')){
      const typeId=randomUUID();
      await q('INSERT INTO leave_types(id,company_id,code,name,paid,tracks_balance,annual_entitlement,accrual,carry_forward_max,status,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)',[typeId,c.company_id,'GEN','General leave',1,1,null,'none',null,'Active',now]);
      for(const e of await q('SELECT id,employee_id,request_id,days,reason,created_at,actor_id FROM leave_balance_entries WHERE company_id=?',[c.company_id])){
        await q('INSERT INTO leave_ledger(id,company_id,employee_id,leave_type_id,entry_type,days,effective_date,request_id,idempotency_key,reason,created_at,actor_id) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)',[randomUUID(),c.company_id,e.employee_id,typeId,e.request_id?'debit':'credit',e.days,String(e.created_at).slice(0,10),e.request_id,e.request_id?`debit:${e.request_id}`:`legacy:${e.id}`,e.reason,e.created_at,e.actor_id]);
        if(e.request_id)await q('UPDATE leave_requests SET leave_type_id=? WHERE id=? AND company_id=?',[typeId,e.request_id,c.company_id]);
      }
    }
  }},
  {version:7,name:'work_modes_and_regularization',statements:[
    'ALTER TABLE punches ADD COLUMN work_mode VARCHAR(16)',
    'CREATE TABLE IF NOT EXISTS regularization_requests (id VARCHAR(64) PRIMARY KEY, company_id VARCHAR(64) NOT NULL, employee_id VARCHAR(64) NOT NULL, occurred_at VARCHAR(40) NOT NULL, direction VARCHAR(8) NOT NULL, reason VARCHAR(500) NOT NULL, status VARCHAR(16) NOT NULL, submitted_by VARCHAR(64) NOT NULL, submitted_at VARCHAR(40) NOT NULL, decided_by VARCHAR(64), decided_at VARCHAR(40), decision_reason VARCHAR(500), punch_id VARCHAR(64), FOREIGN KEY (company_id) REFERENCES companies(id), FOREIGN KEY (employee_id) REFERENCES employees(id), FOREIGN KEY (punch_id) REFERENCES punches(id))'
  ]},
  {version:8,name:'dated_shift_rosters',statements:[
    'CREATE TABLE IF NOT EXISTS shift_rosters (id VARCHAR(64) PRIMARY KEY, company_id VARCHAR(64) NOT NULL, employee_id VARCHAR(64) NOT NULL, shift_date VARCHAR(10) NOT NULL, shift_start VARCHAR(40) NOT NULL, shift_end VARCHAR(40) NOT NULL, capture_start VARCHAR(40) NOT NULL, capture_end VARCHAR(40) NOT NULL, grace_minutes INTEGER NOT NULL, created_at VARCHAR(40) NOT NULL, created_by VARCHAR(64) NOT NULL, UNIQUE(company_id,employee_id,shift_date), FOREIGN KEY(company_id) REFERENCES companies(id), FOREIGN KEY(employee_id) REFERENCES employees(id))'
  ]},
  {version:9,name:'roster_revision_history',statements:[
    'CREATE TABLE IF NOT EXISTS shift_roster_revisions (id VARCHAR(64) PRIMARY KEY, company_id VARCHAR(64) NOT NULL, roster_id VARCHAR(64) NOT NULL, before_data TEXT NOT NULL, after_data TEXT NOT NULL, reason VARCHAR(500) NOT NULL, actor_id VARCHAR(64) NOT NULL, created_at VARCHAR(40) NOT NULL, FOREIGN KEY(company_id) REFERENCES companies(id), FOREIGN KEY(roster_id) REFERENCES shift_rosters(id))'
  ]},
  {version:10,name:'site_time_zone_history',statements:[
    'CREATE TABLE IF NOT EXISTS site_time_zones (id VARCHAR(64) PRIMARY KEY, company_id VARCHAR(64) NOT NULL, site_id VARCHAR(64) NOT NULL, effective_from VARCHAR(10) NOT NULL, time_zone VARCHAR(64) NOT NULL, recorded_at VARCHAR(40) NOT NULL, recorded_by VARCHAR(64) NOT NULL, UNIQUE(site_id,effective_from), FOREIGN KEY(company_id) REFERENCES companies(id), FOREIGN KEY(site_id) REFERENCES sites(id))'
  ],run:async q=>{for(const site of await q('SELECT id,company_id,time_zone FROM sites'))await q('INSERT INTO site_time_zones(id,company_id,site_id,effective_from,time_zone,recorded_at,recorded_by) VALUES(?,?,?,?,?,?,?)',[randomUUID(),site.company_id,site.id,'0001-01-01',site.time_zone,new Date().toISOString(),'migration:10:assumed'])}},
  {version:11,name:'payroll_period_drafts',statements:[
    'CREATE TABLE IF NOT EXISTS payroll_period_drafts (id VARCHAR(64) PRIMARY KEY, company_id VARCHAR(64) NOT NULL, period VARCHAR(7) NOT NULL, created_at VARCHAR(40) NOT NULL, created_by VARCHAR(64) NOT NULL, UNIQUE(company_id,period), FOREIGN KEY(company_id) REFERENCES companies(id))'
  ]},
  {version:12,name:'employee_birthday_month_day',statements:['ALTER TABLE employees ADD COLUMN birthday_mmdd VARCHAR(5)']},
  {version:13,name:'gateway_heartbeat',statements:['CREATE TABLE IF NOT EXISTS device_heartbeats (device_id VARCHAR(64) PRIMARY KEY, company_id VARCHAR(64) NOT NULL, received_at VARCHAR(40) NOT NULL, FOREIGN KEY(device_id) REFERENCES devices(id), FOREIGN KEY(company_id) REFERENCES companies(id))']},
  {version:14,name:'payroll_evidence_snapshots',statements:['CREATE TABLE IF NOT EXISTS payroll_evidence_snapshots (id VARCHAR(64) PRIMARY KEY, company_id VARCHAR(64) NOT NULL, draft_id VARCHAR(64) NOT NULL, created_at VARCHAR(40) NOT NULL, created_by VARCHAR(64) NOT NULL, payload TEXT NOT NULL, sha256 VARCHAR(64) NOT NULL, FOREIGN KEY(company_id) REFERENCES companies(id), FOREIGN KEY(draft_id) REFERENCES payroll_period_drafts(id))']},
  {version:15,name:'payroll_evidence_reviews',statements:['CREATE TABLE IF NOT EXISTS payroll_evidence_reviews (id VARCHAR(64) PRIMARY KEY, company_id VARCHAR(64) NOT NULL, snapshot_id VARCHAR(64) NOT NULL, reviewer_id VARCHAR(64) NOT NULL, note VARCHAR(500) NOT NULL, created_at VARCHAR(40) NOT NULL, UNIQUE(snapshot_id,reviewer_id), FOREIGN KEY(company_id) REFERENCES companies(id), FOREIGN KEY(snapshot_id) REFERENCES payroll_evidence_snapshots(id))']},
  {version:16,name:'manual_payroll_handoffs',statements:['CREATE TABLE IF NOT EXISTS manual_payroll_handoffs (id VARCHAR(64) PRIMARY KEY, company_id VARCHAR(64) NOT NULL, draft_id VARCHAR(64) NOT NULL, snapshot_id VARCHAR(64) NOT NULL, status VARCHAR(16) NOT NULL, payload TEXT NOT NULL, sha256 VARCHAR(64) NOT NULL, prepared_by VARCHAR(64) NOT NULL, prepared_at VARCHAR(40) NOT NULL, decided_by VARCHAR(64), decided_at VARCHAR(40), decision_note VARCHAR(500), FOREIGN KEY(company_id) REFERENCES companies(id), FOREIGN KEY(draft_id) REFERENCES payroll_period_drafts(id), FOREIGN KEY(snapshot_id) REFERENCES payroll_evidence_snapshots(id))']},
  {version:17,name:'manual_payroll_reopen',statements:['ALTER TABLE manual_payroll_handoffs ADD COLUMN reopened_by VARCHAR(64)','ALTER TABLE manual_payroll_handoffs ADD COLUMN reopened_at VARCHAR(40)','ALTER TABLE manual_payroll_handoffs ADD COLUMN reopen_note VARCHAR(500)']},
  {version:18,name:'payroll_policy_absences',statements:['CREATE TABLE IF NOT EXISTS payroll_policies (id VARCHAR(64) PRIMARY KEY, company_id VARCHAR(64) NOT NULL, effective_from VARCHAR(10) NOT NULL, rule VARCHAR(40) NOT NULL, reason VARCHAR(500) NOT NULL, created_at VARCHAR(40) NOT NULL, created_by VARCHAR(64) NOT NULL, UNIQUE(company_id,effective_from), FOREIGN KEY(company_id) REFERENCES companies(id))','CREATE TABLE IF NOT EXISTS payroll_confirmed_absences (id VARCHAR(64) PRIMARY KEY, company_id VARCHAR(64) NOT NULL, employee_id VARCHAR(64) NOT NULL, absence_date VARCHAR(10) NOT NULL, roster_id VARCHAR(64) NOT NULL, reason VARCHAR(500) NOT NULL, confirmed_at VARCHAR(40) NOT NULL, confirmed_by VARCHAR(64) NOT NULL, revoked_at VARCHAR(40), revoked_by VARCHAR(64), revoke_reason VARCHAR(500), FOREIGN KEY(company_id) REFERENCES companies(id), FOREIGN KEY(employee_id) REFERENCES employees(id), FOREIGN KEY(roster_id) REFERENCES shift_rosters(id))']},
  {version:19,name:'attendance_policy_review_overtime',statements:[
    'CREATE TABLE IF NOT EXISTS attendance_policies (id VARCHAR(64) PRIMARY KEY, company_id VARCHAR(64) NOT NULL, effective_from VARCHAR(10) NOT NULL, max_overtime_minutes INTEGER NOT NULL, reason VARCHAR(500) NOT NULL, created_at VARCHAR(40) NOT NULL, created_by VARCHAR(64) NOT NULL, UNIQUE(company_id,effective_from), FOREIGN KEY(company_id) REFERENCES companies(id))',
    'CREATE TABLE IF NOT EXISTS attendance_reviews (id VARCHAR(64) PRIMARY KEY, company_id VARCHAR(64) NOT NULL, roster_id VARCHAR(64) NOT NULL, evidence_hash VARCHAR(64) NOT NULL, disposition VARCHAR(30) NOT NULL, reason VARCHAR(500) NOT NULL, created_at VARCHAR(40) NOT NULL, created_by VARCHAR(64) NOT NULL, FOREIGN KEY(company_id) REFERENCES companies(id), FOREIGN KEY(roster_id) REFERENCES shift_rosters(id))',
    'CREATE TABLE IF NOT EXISTS overtime_requests (id VARCHAR(64) PRIMARY KEY, company_id VARCHAR(64) NOT NULL, roster_id VARCHAR(64) NOT NULL, employee_id VARCHAR(64) NOT NULL, policy_id VARCHAR(64) NOT NULL, requested_minutes INTEGER NOT NULL, evidence_hash VARCHAR(64) NOT NULL, reason VARCHAR(500) NOT NULL, status VARCHAR(16) NOT NULL, submitted_by VARCHAR(64) NOT NULL, submitted_at VARCHAR(40) NOT NULL, decided_by VARCHAR(64), decided_at VARCHAR(40), decision_reason VARCHAR(500), FOREIGN KEY(company_id) REFERENCES companies(id), FOREIGN KEY(roster_id) REFERENCES shift_rosters(id), FOREIGN KEY(policy_id) REFERENCES attendance_policies(id))'
  ]},
  {version:20,name:'payroll_reconciliation_versions',statements:[
    'CREATE TABLE IF NOT EXISTS payroll_reconciliation (draft_id VARCHAR(64) PRIMARY KEY, company_id VARCHAR(64) NOT NULL, state VARCHAR(16) NOT NULL, changed_at VARCHAR(40) NOT NULL, changed_by VARCHAR(64) NOT NULL, FOREIGN KEY(draft_id) REFERENCES payroll_period_drafts(id), FOREIGN KEY(company_id) REFERENCES companies(id))',
    'CREATE TABLE IF NOT EXISTS payroll_reconciliation_events (id VARCHAR(64) PRIMARY KEY, company_id VARCHAR(64) NOT NULL, draft_id VARCHAR(64) NOT NULL, from_state VARCHAR(16) NOT NULL, to_state VARCHAR(16) NOT NULL, reason_code VARCHAR(40) NOT NULL, reason VARCHAR(500) NOT NULL, actor_id VARCHAR(64) NOT NULL, created_at VARCHAR(40) NOT NULL, FOREIGN KEY(draft_id) REFERENCES payroll_period_drafts(id), FOREIGN KEY(company_id) REFERENCES companies(id))',
    'CREATE TABLE IF NOT EXISTS payroll_calculation_versions (id VARCHAR(64) PRIMARY KEY, company_id VARCHAR(64) NOT NULL, draft_id VARCHAR(64) NOT NULL, version INTEGER NOT NULL, payload TEXT NOT NULL, sha256 VARCHAR(64) NOT NULL, created_at VARCHAR(40) NOT NULL, created_by VARCHAR(64) NOT NULL, UNIQUE(draft_id,version), FOREIGN KEY(draft_id) REFERENCES payroll_period_drafts(id), FOREIGN KEY(company_id) REFERENCES companies(id))'
  ]},
  {version:21,name:'immutable_calculation_versions',statements:[],run:async(q,provider)=>{if(provider!=='sqlite')return;await q("CREATE TRIGGER IF NOT EXISTS payroll_calculation_version_no_update BEFORE UPDATE ON payroll_calculation_versions BEGIN SELECT RAISE(ABORT, 'Calculation versions are immutable'); END");await q("CREATE TRIGGER IF NOT EXISTS payroll_calculation_version_no_delete BEFORE DELETE ON payroll_calculation_versions BEGIN SELECT RAISE(ABORT, 'Calculation versions are immutable'); END")}},
  {version:22,name:'sealed_source_guards',statements:[],run:async(q,provider)=>{
    if(provider!=='sqlite')return;
    const sealed="payroll_period_drafts d JOIN payroll_reconciliation p ON p.draft_id=d.id AND p.company_id=d.company_id AND p.state='Sealed'";
    const guard=(company,from,to)=>`EXISTS (SELECT 1 FROM ${sealed} WHERE d.company_id=${company} AND d.period||'-01'<=${to} AND date(d.period||'-01','+1 month')>${from})`;
    const rules=[
      ['punches',x=>guard(`${x}.company_id`,`date(${x}.occurred_at,'-2 days')`,`date(${x}.occurred_at,'+2 days')`)],
      ['regularization_requests',x=>guard(`${x}.company_id`,`date(${x}.occurred_at,'-2 days')`,`date(${x}.occurred_at,'+2 days')`)],
      ['leave_requests',x=>guard(`${x}.company_id`,`${x}.start_date`,`${x}.end_date`)],
      ['payroll_confirmed_absences',x=>guard(`${x}.company_id`,`${x}.absence_date`,`${x}.absence_date`)],
      ['shift_rosters',x=>guard(`${x}.company_id`,`${x}.shift_date`,`${x}.shift_date`)],
      ['overtime_requests',x=>`EXISTS (SELECT 1 FROM ${sealed} WHERE d.company_id=${x}.company_id AND EXISTS (SELECT 1 FROM shift_rosters r WHERE r.id=${x}.roster_id AND r.company_id=d.company_id AND substr(r.shift_date,1,7)=d.period))`],
      ['leave_holidays',x=>guard(`${x}.company_id`,`${x}.holiday_date`,`${x}.holiday_date`)],
      ['optional_holidays',x=>guard(`${x}.company_id`,`${x}.holiday_date`,`${x}.holiday_date`)],
      ['holiday_requests',x=>`EXISTS (SELECT 1 FROM ${sealed} WHERE d.company_id=${x}.company_id AND EXISTS (SELECT 1 FROM optional_holidays h WHERE h.id=${x}.holiday_id AND h.company_id=d.company_id AND substr(h.holiday_date,1,7)=d.period))`]
    ];
    for(const [table,condition] of rules)for(const [op,ref] of [['INSERT','NEW'],['DELETE','OLD'],['UPDATE','BOTH']]){const when=ref==='BOTH'?`(${condition('OLD')}) OR (${condition('NEW')})`:condition(ref);await q(`CREATE TRIGGER IF NOT EXISTS sealed_${table}_${op.toLowerCase()} BEFORE ${op} ON ${table} WHEN ${when} BEGIN SELECT RAISE(ABORT, 'Sealed period source is locked'); END`)}
  }},
  {version:23,name:'site_aware_sealed_source_guards',statements:[],run:async(q,provider)=>{
    if(provider!=='sqlite')return;
    for(const table of ['punches','regularization_requests'])for(const [op,ref] of [['INSERT','NEW'],['DELETE','OLD'],['UPDATE','BOTH']]){
      await q(`DROP TRIGGER IF EXISTS sealed_${table}_${op.toLowerCase()}`);
      const condition=x=>`EXISTS (SELECT 1 FROM payroll_period_drafts d JOIN payroll_reconciliation p ON p.draft_id=d.id AND p.company_id=d.company_id AND p.state='Sealed' WHERE d.company_id=${x}.company_id AND ${sealedTimeMatch(`${x}.company_id`,`${x}.employee_id`,`${x}.occurred_at`)})`;
      const when=ref==='BOTH'?`(${condition('OLD')}) OR (${condition('NEW')})`:condition(ref);
      await q(`CREATE TRIGGER sealed_${table}_${op.toLowerCase()} BEFORE ${op} ON ${table} WHEN ${when} BEGIN SELECT RAISE(ABORT, 'Sealed period source is locked'); END`);
    }
  }},
  {version:24,name:'sealed_policy_and_employment_guards',statements:[],run:async(q,provider)=>{
    if(provider!=='sqlite')return;
    const sealed="payroll_period_drafts d JOIN payroll_reconciliation p ON p.draft_id=d.id AND p.company_id=d.company_id AND p.state='Sealed'";
    const overlaps=(x,from,to)=>`EXISTS (SELECT 1 FROM ${sealed} WHERE d.company_id=${x}.company_id AND ${from}<date(d.period||'-01','+1 month') AND (${to} IS NULL OR ${to}>=d.period||'-01'))`;
    const rules=[
      ['employments',x=>overlaps(x,`${x}.start_date`,`${x}.end_date`)],
      ['employee_assignments',x=>overlaps(x,`${x}.effective_from`,`${x}.effective_to`)],
      ['payroll_policies',x=>`EXISTS (SELECT 1 FROM ${sealed} WHERE d.company_id=${x}.company_id AND ${x}.effective_from<date(d.period||'-01','+1 month'))`],
      ['attendance_policies',x=>`EXISTS (SELECT 1 FROM ${sealed} WHERE d.company_id=${x}.company_id AND ${x}.effective_from<date(d.period||'-01','+1 month'))`],
      ['site_time_zones',x=>`EXISTS (SELECT 1 FROM ${sealed} WHERE d.company_id=${x}.company_id AND ${x}.effective_from<date(d.period||'-01','+1 month') AND EXISTS (SELECT 1 FROM employee_assignments a WHERE a.company_id=d.company_id AND a.site_id=${x}.site_id AND a.effective_from<date(d.period||'-01','+1 month') AND (a.effective_to IS NULL OR a.effective_to>=d.period||'-01')))`],
      ['leave_types',x=>`EXISTS (SELECT 1 FROM ${sealed} WHERE d.company_id=${x}.company_id AND EXISTS (SELECT 1 FROM leave_requests l WHERE l.company_id=d.company_id AND l.leave_type_id=${x}.id AND l.status='Approved' AND l.start_date<date(d.period||'-01','+1 month') AND l.end_date>=d.period||'-01'))`]
    ];
    for(const [table,condition] of rules)for(const [op,ref] of [['INSERT','NEW'],['DELETE','OLD'],['UPDATE','BOTH']]){const when=ref==='BOTH'?`(${condition('OLD')}) OR (${condition('NEW')})`:condition(ref);await q(`CREATE TRIGGER sealed_${table}_${op.toLowerCase()} BEFORE ${op} ON ${table} WHEN ${when} BEGIN SELECT RAISE(ABORT, 'Sealed period source is locked'); END`)}
  }},
  {version:25,name:'arrears_review_requests',statements:[
    'CREATE TABLE IF NOT EXISTS payroll_arrears (id VARCHAR(64) PRIMARY KEY, company_id VARCHAR(64) NOT NULL, source_draft_id VARCHAR(64) NOT NULL, source_version_id VARCHAR(64) NOT NULL, target_draft_id VARCHAR(64) NOT NULL, employee_id VARCHAR(64) NOT NULL, payable_day_delta INTEGER NOT NULL, overtime_minute_delta INTEGER NOT NULL, reason VARCHAR(500) NOT NULL, status VARCHAR(16) NOT NULL, submitted_by VARCHAR(64) NOT NULL, submitted_at VARCHAR(40) NOT NULL, decided_by VARCHAR(64), decided_at VARCHAR(40), decision_reason VARCHAR(500), FOREIGN KEY(company_id) REFERENCES companies(id), FOREIGN KEY(source_draft_id) REFERENCES payroll_period_drafts(id), FOREIGN KEY(target_draft_id) REFERENCES payroll_period_drafts(id), FOREIGN KEY(source_version_id) REFERENCES payroll_calculation_versions(id), FOREIGN KEY(employee_id) REFERENCES employees(id))'
  ]},
  {version:26,name:'sealed_payroll_snapshots',statements:[
    'CREATE TABLE IF NOT EXISTS payroll_sealed_snapshots (id VARCHAR(64) PRIMARY KEY, company_id VARCHAR(64) NOT NULL, draft_id VARCHAR(64) NOT NULL, version INTEGER NOT NULL, calculation_version_id VARCHAR(64) NOT NULL, evidence_snapshot_id VARCHAR(64) NOT NULL, payload TEXT NOT NULL, sha256 VARCHAR(64) NOT NULL, sealed_at VARCHAR(40) NOT NULL, sealed_by VARCHAR(64) NOT NULL, reason VARCHAR(500) NOT NULL, UNIQUE(draft_id,version), FOREIGN KEY(company_id) REFERENCES companies(id), FOREIGN KEY(draft_id) REFERENCES payroll_period_drafts(id), FOREIGN KEY(calculation_version_id) REFERENCES payroll_calculation_versions(id), FOREIGN KEY(evidence_snapshot_id) REFERENCES payroll_evidence_snapshots(id))'
  ],run:async(q,provider)=>{if(provider!=='sqlite')return;for(const op of ['UPDATE','DELETE']){await q(`CREATE TRIGGER sealed_snapshot_no_${op.toLowerCase()} BEFORE ${op} ON payroll_sealed_snapshots BEGIN SELECT RAISE(ABORT, 'Sealed snapshots are immutable'); END`);await q(`CREATE TRIGGER sealed_evidence_no_${op.toLowerCase()} BEFORE ${op} ON payroll_evidence_snapshots WHEN EXISTS (SELECT 1 FROM payroll_sealed_snapshots s WHERE s.evidence_snapshot_id=OLD.id AND s.company_id=OLD.company_id) BEGIN SELECT RAISE(ABORT, 'Sealed snapshots are immutable'); END`)}}},
  {version:27,name:'sealed_arrears_protection',statements:[],run:async(q,provider)=>{if(provider!=='sqlite')return;const condition=x=>`EXISTS (SELECT 1 FROM payroll_reconciliation r WHERE r.draft_id=${x}.target_draft_id AND r.company_id=${x}.company_id AND r.state='Sealed')`;for(const [op,ref] of [['INSERT','NEW'],['UPDATE','BOTH'],['DELETE','OLD']]){const when=ref==='BOTH'?`(${condition('OLD')}) OR (${condition('NEW')})`:condition(ref);await q(`CREATE TRIGGER sealed_arrears_${op.toLowerCase()} BEFORE ${op} ON payroll_arrears WHEN ${when} BEGIN SELECT RAISE(ABORT, 'Sealed period source is locked'); END`)}await q("CREATE TRIGGER decided_arrears_no_update BEFORE UPDATE ON payroll_arrears WHEN OLD.status IN ('Approved','Rejected') BEGIN SELECT RAISE(ABORT, 'Decided arrears are immutable'); END");await q("CREATE TRIGGER decided_arrears_no_delete BEFORE DELETE ON payroll_arrears WHEN OLD.status IN ('Approved','Rejected') BEGIN SELECT RAISE(ABORT, 'Decided arrears are immutable'); END")}},
  {version:28,name:'arrears_voids',statements:['CREATE TABLE IF NOT EXISTS payroll_arrears_voids (id VARCHAR(64) PRIMARY KEY, company_id VARCHAR(64) NOT NULL, arrears_id VARCHAR(64) NOT NULL UNIQUE, reason VARCHAR(500) NOT NULL, actor_id VARCHAR(64) NOT NULL, created_at VARCHAR(40) NOT NULL, FOREIGN KEY(company_id) REFERENCES companies(id), FOREIGN KEY(arrears_id) REFERENCES payroll_arrears(id))'],run:async(q,provider)=>{if(provider!=='sqlite')return;await q("CREATE TRIGGER sealed_arrears_void_insert BEFORE INSERT ON payroll_arrears_voids WHEN EXISTS (SELECT 1 FROM payroll_arrears a JOIN payroll_reconciliation r ON r.company_id=a.company_id AND r.draft_id=a.target_draft_id AND r.state='Sealed' WHERE a.id=NEW.arrears_id AND a.company_id=NEW.company_id) BEGIN SELECT RAISE(ABORT, 'Sealed period source is locked'); END");for(const op of ['UPDATE','DELETE'])await q(`CREATE TRIGGER arrears_void_no_${op.toLowerCase()} BEFORE ${op} ON payroll_arrears_voids BEGIN SELECT RAISE(ABORT, 'Arrears voids are immutable'); END`)}},
  {version:29,name:'append_only_leave_ledger',statements:[],run:async(q,provider)=>{if(provider!=='sqlite')return;for(const op of ['UPDATE','DELETE'])await q(`CREATE TRIGGER leave_ledger_no_${op.toLowerCase()} BEFORE ${op} ON leave_ledger BEGIN SELECT RAISE(ABORT, 'Leave ledger entries are immutable'); END`)}},
  {version:30,name:'leave_ledger_reversal_link',statements:['ALTER TABLE leave_ledger ADD COLUMN reverses_entry_id VARCHAR(64)','CREATE UNIQUE INDEX IF NOT EXISTS leave_ledger_one_reversal ON leave_ledger(company_id,reverses_entry_id)']},
  {version:31,name:'device_site_binding',statements:['ALTER TABLE devices ADD COLUMN site_id VARCHAR(64)']},
  {version:32,name:'site_access_indexes',statements:['CREATE INDEX IF NOT EXISTS punches_company_time_id ON punches(company_id,occurred_at,id)','CREATE INDEX IF NOT EXISTS assignments_employee_dates ON employee_assignments(company_id,employee_id,effective_from,effective_to)','CREATE INDEX IF NOT EXISTS rosters_employee_capture ON shift_rosters(company_id,employee_id,capture_start,capture_end)']},
  {version:33,name:'device_site_assignment_history',statements:['ALTER TABLE devices ADD COLUMN site_access_from VARCHAR(40)','CREATE TABLE IF NOT EXISTS device_site_bindings (id VARCHAR(64) PRIMARY KEY,company_id VARCHAR(64) NOT NULL,device_id VARCHAR(64) NOT NULL,site_id VARCHAR(64) NOT NULL,reason VARCHAR(500) NOT NULL,created_at VARCHAR(40) NOT NULL,created_by VARCHAR(64) NOT NULL,UNIQUE(company_id,device_id),FOREIGN KEY(company_id) REFERENCES companies(id),FOREIGN KEY(device_id) REFERENCES devices(id),FOREIGN KEY(site_id) REFERENCES sites(id))'],run:async(q,provider)=>{if(provider!=='sqlite')return;for(const op of ['UPDATE','DELETE'])await q(`CREATE TRIGGER device_binding_no_${op.toLowerCase()} BEFORE ${op} ON device_site_bindings BEGIN SELECT RAISE(ABORT, 'Device site binding history is immutable'); END`);await q("CREATE TRIGGER device_site_immutable BEFORE UPDATE OF site_id,site_access_from ON devices WHEN OLD.site_id IS NOT NULL AND (NEW.site_id IS NOT OLD.site_id OR NEW.site_access_from IS NOT OLD.site_access_from) BEGIN SELECT RAISE(ABORT, 'Device site binding is immutable'); END")}},
  {version:34,name:'device_credential_revocations',statements:['CREATE TABLE IF NOT EXISTS device_credential_revocations (id VARCHAR(64) PRIMARY KEY,company_id VARCHAR(64) NOT NULL,device_id VARCHAR(64) NOT NULL,reason VARCHAR(500) NOT NULL,revoked_at VARCHAR(40) NOT NULL,revoked_by VARCHAR(64) NOT NULL,FOREIGN KEY(company_id) REFERENCES companies(id),FOREIGN KEY(device_id) REFERENCES devices(id))'],run:async(q,provider)=>{if(provider!=='sqlite')return;for(const op of ['UPDATE','DELETE'])await q(`CREATE TRIGGER device_credential_revocations_no_${op.toLowerCase()} BEFORE ${op} ON device_credential_revocations BEGIN SELECT RAISE(ABORT, 'Credential revocation history is immutable'); END`)}},
  {version:35,name:'device_mapping_audit',statements:['CREATE TABLE IF NOT EXISTS device_mapping_history (id VARCHAR(64) PRIMARY KEY,company_id VARCHAR(64) NOT NULL,device_id VARCHAR(64) NOT NULL,device_employee_code VARCHAR(128) NOT NULL,old_employee_id VARCHAR(64),new_employee_id VARCHAR(64) NOT NULL,changed_at VARCHAR(40) NOT NULL,changed_by VARCHAR(64) NOT NULL,FOREIGN KEY(company_id) REFERENCES companies(id),FOREIGN KEY(device_id) REFERENCES devices(id))','CREATE INDEX IF NOT EXISTS device_mapping_history_lookup ON device_mapping_history(company_id,device_id,device_employee_code,changed_at)'],run:async(q,provider)=>{if(provider!=='sqlite')return;for(const op of ['UPDATE','DELETE'])await q(`CREATE TRIGGER device_mapping_history_no_${op.toLowerCase()} BEFORE ${op} ON device_mapping_history BEGIN SELECT RAISE(ABORT, 'Device mapping history is immutable'); END`)}},
  {version:36,name:'device_mapping_reviews',statements:['CREATE TABLE IF NOT EXISTS device_mapping_reviews (id VARCHAR(64) PRIMARY KEY,company_id VARCHAR(64) NOT NULL,device_id VARCHAR(64) NOT NULL,event_log_id VARCHAR(64) NOT NULL UNIQUE,employee_id VARCHAR(64) NOT NULL,punch_id VARCHAR(64) NOT NULL,device_employee_code VARCHAR(128) NOT NULL,occurred_at VARCHAR(40) NOT NULL,original_employee_id VARCHAR(64),original_reason VARCHAR(500) NOT NULL,reason VARCHAR(500) NOT NULL,reviewed_at VARCHAR(40) NOT NULL,reviewed_by VARCHAR(64) NOT NULL,FOREIGN KEY(company_id) REFERENCES companies(id),FOREIGN KEY(device_id) REFERENCES devices(id),FOREIGN KEY(event_log_id) REFERENCES device_event_log(id),FOREIGN KEY(employee_id) REFERENCES employees(id),FOREIGN KEY(punch_id) REFERENCES punches(id))'],run:async(q,provider)=>{if(provider!=='sqlite')return;for(const op of ['UPDATE','DELETE'])await q(`CREATE TRIGGER device_mapping_reviews_no_${op.toLowerCase()} BEFORE ${op} ON device_mapping_reviews BEGIN SELECT RAISE(ABORT, 'Device mapping review is immutable'); END`)}},
  {version:37,name:'payroll_site_signoffs',statements:[
    'CREATE TABLE IF NOT EXISTS payroll_site_signoff_policies (draft_id VARCHAR(64) PRIMARY KEY,company_id VARCHAR(64) NOT NULL,reason VARCHAR(500) NOT NULL,enabled_at VARCHAR(40) NOT NULL,enabled_by VARCHAR(64) NOT NULL,FOREIGN KEY(company_id) REFERENCES companies(id),FOREIGN KEY(draft_id) REFERENCES payroll_period_drafts(id))',
    'CREATE TABLE IF NOT EXISTS payroll_site_signoffs (id VARCHAR(64) PRIMARY KEY,company_id VARCHAR(64) NOT NULL,draft_id VARCHAR(64) NOT NULL,version_id VARCHAR(64) NOT NULL,closing_event_id VARCHAR(64) NOT NULL,site_id VARCHAR(64) NOT NULL,payload TEXT NOT NULL,sha256 VARCHAR(64) NOT NULL,signed_at VARCHAR(40) NOT NULL,signed_by VARCHAR(64) NOT NULL,FOREIGN KEY(company_id) REFERENCES companies(id),FOREIGN KEY(draft_id) REFERENCES payroll_period_drafts(id),FOREIGN KEY(version_id) REFERENCES payroll_calculation_versions(id),FOREIGN KEY(site_id) REFERENCES sites(id))',
    'CREATE INDEX IF NOT EXISTS payroll_site_signoffs_lookup ON payroll_site_signoffs(company_id,draft_id,version_id,closing_event_id,site_id)',
    'CREATE TABLE IF NOT EXISTS payroll_site_signoff_withdrawals (id VARCHAR(64) PRIMARY KEY,company_id VARCHAR(64) NOT NULL,signoff_id VARCHAR(64) NOT NULL UNIQUE,reason VARCHAR(500) NOT NULL,withdrawn_at VARCHAR(40) NOT NULL,withdrawn_by VARCHAR(64) NOT NULL,FOREIGN KEY(company_id) REFERENCES companies(id),FOREIGN KEY(signoff_id) REFERENCES payroll_site_signoffs(id))'
  ],run:async(q,provider)=>{if(provider!=='sqlite')return;for(const table of ['payroll_site_signoff_policies','payroll_site_signoffs','payroll_site_signoff_withdrawals'])for(const op of ['UPDATE','DELETE'])await q(`CREATE TRIGGER ${table}_no_${op.toLowerCase()} BEFORE ${op} ON ${table} BEGIN SELECT RAISE(ABORT, 'Site sign-off records are immutable'); END`);for(const table of ['payroll_site_signoff_policies','payroll_site_signoffs'])await q(`CREATE TRIGGER ${table}_closing_only BEFORE INSERT ON ${table} WHEN NOT EXISTS (SELECT 1 FROM payroll_reconciliation r WHERE r.draft_id=NEW.draft_id AND r.company_id=NEW.company_id AND r.state='Closing') BEGIN SELECT RAISE(ABORT, 'Site sign-off requires reconciliation'); END`);await q("CREATE TRIGGER site_signoff_withdrawal_closing_only BEFORE INSERT ON payroll_site_signoff_withdrawals WHEN NOT EXISTS (SELECT 1 FROM payroll_site_signoffs s JOIN payroll_reconciliation r ON r.draft_id=s.draft_id AND r.company_id=s.company_id AND r.state='Closing' WHERE s.id=NEW.signoff_id AND s.company_id=NEW.company_id) BEGIN SELECT RAISE(ABORT, 'Site sign-off requires reconciliation'); END")}},
  {version:38,name:'shift_masters_rosters_swaps',statements:[
    'CREATE TABLE IF NOT EXISTS shift_masters (id VARCHAR(64) PRIMARY KEY,company_id VARCHAR(64) NOT NULL,code VARCHAR(32) NOT NULL,version INTEGER NOT NULL DEFAULT 1,name VARCHAR(150) NOT NULL,start_time VARCHAR(5) NOT NULL,end_time VARCHAR(5) NOT NULL,break_minutes INTEGER NOT NULL DEFAULT 30,grace_minutes INTEGER NOT NULL DEFAULT 10,half_day_minutes INTEGER NOT NULL DEFAULT 240,min_present_minutes INTEGER NOT NULL DEFAULT 420,overnight INTEGER NOT NULL DEFAULT 0,capture_before_minutes INTEGER NOT NULL DEFAULT 60,capture_after_minutes INTEGER NOT NULL DEFAULT 90,min_rest_hours INTEGER NOT NULL DEFAULT 11,site_id VARCHAR(64),status VARCHAR(16) NOT NULL DEFAULT \'Active\',created_at VARCHAR(40) NOT NULL,created_by VARCHAR(64) NOT NULL,UNIQUE(company_id,code,version),FOREIGN KEY(company_id) REFERENCES companies(id))',
    'ALTER TABLE shift_rosters ADD COLUMN shift_master_id VARCHAR(64)',
    'ALTER TABLE shift_rosters ADD COLUMN shift_version INTEGER',
    "ALTER TABLE shift_rosters ADD COLUMN status VARCHAR(16) NOT NULL DEFAULT 'Published'",
    'ALTER TABLE shift_rosters ADD COLUMN break_minutes INTEGER NOT NULL DEFAULT 0',
    'ALTER TABLE shift_rosters ADD COLUMN half_day_minutes INTEGER NOT NULL DEFAULT 240',
    'ALTER TABLE shift_rosters ADD COLUMN min_present_minutes INTEGER NOT NULL DEFAULT 420',
    'CREATE TABLE IF NOT EXISTS shift_swap_requests (id VARCHAR(64) PRIMARY KEY,company_id VARCHAR(64) NOT NULL,requester_employee_id VARCHAR(64) NOT NULL,requester_roster_id VARCHAR(64) NOT NULL,colleague_employee_id VARCHAR(64) NOT NULL,colleague_roster_id VARCHAR(64) NOT NULL,reason VARCHAR(500) NOT NULL,status VARCHAR(24) NOT NULL,colleague_decided_at VARCHAR(40),manager_decided_by VARCHAR(64),manager_decided_at VARCHAR(40),decision_reason VARCHAR(500),created_at VARCHAR(40) NOT NULL,FOREIGN KEY(company_id) REFERENCES companies(id),FOREIGN KEY(requester_employee_id) REFERENCES employees(id),FOREIGN KEY(colleague_employee_id) REFERENCES employees(id),FOREIGN KEY(requester_roster_id) REFERENCES shift_rosters(id),FOREIGN KEY(colleague_roster_id) REFERENCES shift_rosters(id))'
  ]},
  {version:39,name:'leave_proration_compoff_encashment',statements:[
    'ALTER TABLE leave_types ADD COLUMN prorate_mid_period INTEGER NOT NULL DEFAULT 1',
    'ALTER TABLE leave_types ADD COLUMN min_service_days INTEGER NOT NULL DEFAULT 0',
    'ALTER TABLE leave_types ADD COLUMN expiry_months INTEGER',
    'ALTER TABLE leave_types ADD COLUMN encashable INTEGER NOT NULL DEFAULT 0',
    'ALTER TABLE leave_types ADD COLUMN encashment_max DECIMAL(7,2)',
    'ALTER TABLE optional_holidays ADD COLUMN site_id VARCHAR(64)',
    'CREATE TABLE IF NOT EXISTS comp_off_requests (id VARCHAR(64) PRIMARY KEY,company_id VARCHAR(64) NOT NULL,employee_id VARCHAR(64) NOT NULL,roster_id VARCHAR(64),work_date VARCHAR(10) NOT NULL,hours_worked DECIMAL(5,2) NOT NULL,credit_days DECIMAL(4,2) NOT NULL,reason VARCHAR(500) NOT NULL,status VARCHAR(16) NOT NULL,expires_at VARCHAR(10),ledger_entry_id VARCHAR(64),submitted_by VARCHAR(64) NOT NULL,submitted_at VARCHAR(40) NOT NULL,decided_by VARCHAR(64),decided_at VARCHAR(40),decision_reason VARCHAR(500),FOREIGN KEY(company_id) REFERENCES companies(id),FOREIGN KEY(employee_id) REFERENCES employees(id))',
    'CREATE TABLE IF NOT EXISTS leave_encashment_requests (id VARCHAR(64) PRIMARY KEY,company_id VARCHAR(64) NOT NULL,employee_id VARCHAR(64) NOT NULL,leave_type_id VARCHAR(64) NOT NULL,days DECIMAL(7,2) NOT NULL,period VARCHAR(7),reason VARCHAR(500) NOT NULL,status VARCHAR(16) NOT NULL,ledger_entry_id VARCHAR(64),submitted_by VARCHAR(64) NOT NULL,submitted_at VARCHAR(40) NOT NULL,decided_by VARCHAR(64),decided_at VARCHAR(40),decision_reason VARCHAR(500),FOREIGN KEY(company_id) REFERENCES companies(id),FOREIGN KEY(employee_id) REFERENCES employees(id),FOREIGN KEY(leave_type_id) REFERENCES leave_types(id))'
  ]},
  {version:40,name:'enterprise_org_profiles_and_work_mode_requests',statements:[
    'ALTER TABLE companies ADD COLUMN legal_code VARCHAR(32)',
    'ALTER TABLE companies ADD COLUMN registration_number VARCHAR(80)',
    'ALTER TABLE companies ADD COLUMN tax_id VARCHAR(80)',
    'ALTER TABLE companies ADD COLUMN country VARCHAR(80)',
    'ALTER TABLE companies ADD COLUMN currency VARCHAR(12)',
    'ALTER TABLE companies ADD COLUMN fy_start_month INTEGER',
    'ALTER TABLE companies ADD COLUMN address VARCHAR(400)',
    'ALTER TABLE companies ADD COLUMN contact_email VARCHAR(190)',
    'ALTER TABLE companies ADD COLUMN contact_phone VARCHAR(40)',
    'ALTER TABLE sites ADD COLUMN site_type VARCHAR(40)',
    'ALTER TABLE sites ADD COLUMN address VARCHAR(400)',
    'ALTER TABLE sites ADD COLUMN city VARCHAR(100)',
    'ALTER TABLE sites ADD COLUMN state VARCHAR(100)',
    'ALTER TABLE sites ADD COLUMN country VARCHAR(80)',
    'ALTER TABLE sites ADD COLUMN postal_code VARCHAR(24)',
    'ALTER TABLE sites ADD COLUMN contact_phone VARCHAR(40)',
    'ALTER TABLE sites ADD COLUMN geofence_radius_m INTEGER',
    'ALTER TABLE employees ADD COLUMN phone VARCHAR(40)',
    'ALTER TABLE employees ADD COLUMN work_mode_default VARCHAR(20)',
    'CREATE TABLE IF NOT EXISTS work_mode_requests (id VARCHAR(64) PRIMARY KEY,company_id VARCHAR(64) NOT NULL,employee_id VARCHAR(64) NOT NULL,mode VARCHAR(20) NOT NULL,start_date VARCHAR(10) NOT NULL,end_date VARCHAR(10) NOT NULL,location_note VARCHAR(200),reason VARCHAR(500) NOT NULL,status VARCHAR(20) NOT NULL,submitted_by VARCHAR(64) NOT NULL,submitted_at VARCHAR(40) NOT NULL,decided_by VARCHAR(64),decided_at VARCHAR(40),decision_reason VARCHAR(500),FOREIGN KEY(company_id) REFERENCES companies(id),FOREIGN KEY(employee_id) REFERENCES employees(id))',
    'CREATE INDEX IF NOT EXISTS work_mode_requests_emp_dates ON work_mode_requests(company_id,employee_id,start_date,end_date)'
  ]},
  {version:41,name:'salary_structures_and_payslips',statements:[
    'CREATE TABLE IF NOT EXISTS salary_components (id VARCHAR(64) PRIMARY KEY,company_id VARCHAR(64) NOT NULL,code VARCHAR(32) NOT NULL,name VARCHAR(120) NOT NULL,category VARCHAR(32) NOT NULL,calc_type VARCHAR(32) NOT NULL,default_value DECIMAL(12,2) NOT NULL DEFAULT 0,taxable INTEGER NOT NULL DEFAULT 1,prorate_on_lop INTEGER NOT NULL DEFAULT 1,is_statutory INTEGER NOT NULL DEFAULT 0,display_order INTEGER NOT NULL DEFAULT 10,status VARCHAR(16) NOT NULL DEFAULT \'Active\',created_at VARCHAR(40) NOT NULL,UNIQUE(company_id,code),FOREIGN KEY(company_id) REFERENCES companies(id))',
    'CREATE TABLE IF NOT EXISTS salary_templates (id VARCHAR(64) PRIMARY KEY,company_id VARCHAR(64) NOT NULL,code VARCHAR(32) NOT NULL,name VARCHAR(140) NOT NULL,description VARCHAR(400),pf_applicable INTEGER NOT NULL DEFAULT 1,pf_wage_ceiling DECIMAL(12,2) NOT NULL DEFAULT 15000,esi_applicable INTEGER NOT NULL DEFAULT 1,pt_applicable INTEGER NOT NULL DEFAULT 1,tds_default_pct DECIMAL(6,2) NOT NULL DEFAULT 0,ot_multiplier DECIMAL(5,2) NOT NULL DEFAULT 1.5,components_json TEXT NOT NULL,status VARCHAR(16) NOT NULL DEFAULT \'Active\',created_at VARCHAR(40) NOT NULL,created_by VARCHAR(64) NOT NULL,UNIQUE(company_id,code),FOREIGN KEY(company_id) REFERENCES companies(id))',
    'CREATE TABLE IF NOT EXISTS employee_salary_structures (id VARCHAR(64) PRIMARY KEY,company_id VARCHAR(64) NOT NULL,employee_id VARCHAR(64) NOT NULL,template_id VARCHAR(64),effective_from VARCHAR(10) NOT NULL,effective_to VARCHAR(10),annual_ctc DECIMAL(14,2) NOT NULL,monthly_gross DECIMAL(14,2) NOT NULL,currency VARCHAR(12) NOT NULL DEFAULT \'INR\',pay_basis VARCHAR(16) NOT NULL DEFAULT \'monthly\',pf_enabled INTEGER NOT NULL DEFAULT 1,pf_capped INTEGER NOT NULL DEFAULT 1,esi_enabled INTEGER NOT NULL DEFAULT 1,pt_enabled INTEGER NOT NULL DEFAULT 1,tax_regime VARCHAR(16) NOT NULL DEFAULT \'new\',monthly_tds_override DECIMAL(12,2),ot_multiplier DECIMAL(5,2) NOT NULL DEFAULT 1.5,components_json TEXT NOT NULL,bank_name VARCHAR(120),bank_account_no VARCHAR(64),bank_ifsc VARCHAR(32),pan_number VARCHAR(32),uan_number VARCHAR(32),pf_number VARCHAR(40),esi_number VARCHAR(40),revision_reason VARCHAR(400),status VARCHAR(16) NOT NULL DEFAULT \'Active\',created_at VARCHAR(40) NOT NULL,created_by VARCHAR(64) NOT NULL,FOREIGN KEY(company_id) REFERENCES companies(id),FOREIGN KEY(employee_id) REFERENCES employees(id))',
    'CREATE INDEX IF NOT EXISTS emp_salary_lookup ON employee_salary_structures(company_id,employee_id,effective_from)',
    'CREATE TABLE IF NOT EXISTS payroll_runs (id VARCHAR(64) PRIMARY KEY,company_id VARCHAR(64) NOT NULL,period VARCHAR(7) NOT NULL,draft_id VARCHAR(64),status VARCHAR(20) NOT NULL DEFAULT \'Draft\',pay_date VARCHAR(10),currency VARCHAR(12) NOT NULL DEFAULT \'INR\',employee_count INTEGER NOT NULL DEFAULT 0,total_gross DECIMAL(14,2) NOT NULL DEFAULT 0,total_deductions DECIMAL(14,2) NOT NULL DEFAULT 0,total_employer_contrib DECIMAL(14,2) NOT NULL DEFAULT 0,total_net_pay DECIMAL(14,2) NOT NULL DEFAULT 0,notes VARCHAR(500),generated_by VARCHAR(64) NOT NULL,generated_at VARCHAR(40) NOT NULL,approved_by VARCHAR(64),approved_at VARCHAR(40),published_by VARCHAR(64),published_at VARCHAR(40),updated_at VARCHAR(40) NOT NULL,UNIQUE(company_id,period),FOREIGN KEY(company_id) REFERENCES companies(id))',
    'CREATE TABLE IF NOT EXISTS payslips (id VARCHAR(64) PRIMARY KEY,company_id VARCHAR(64) NOT NULL,payroll_run_id VARCHAR(64) NOT NULL,employee_id VARCHAR(64) NOT NULL,period VARCHAR(7) NOT NULL,status VARCHAR(20) NOT NULL DEFAULT \'Draft\',salary_structure_id VARCHAR(64),currency VARCHAR(12) NOT NULL DEFAULT \'INR\',calendar_days INTEGER NOT NULL DEFAULT 30,payable_days DECIMAL(6,2) NOT NULL DEFAULT 30,lop_days DECIMAL(6,2) NOT NULL DEFAULT 0,overtime_minutes INTEGER NOT NULL DEFAULT 0,arrears_days DECIMAL(6,2) NOT NULL DEFAULT 0,encashment_days DECIMAL(6,2) NOT NULL DEFAULT 0,annual_ctc DECIMAL(14,2) NOT NULL DEFAULT 0,monthly_ctc DECIMAL(14,2) NOT NULL DEFAULT 0,earnings_json TEXT NOT NULL,deductions_json TEXT NOT NULL,employer_contrib_json TEXT NOT NULL,bonus_amount DECIMAL(12,2) NOT NULL DEFAULT 0,reimbursement_amount DECIMAL(12,2) NOT NULL DEFAULT 0,other_deduction_amount DECIMAL(12,2) NOT NULL DEFAULT 0,adjustment_note VARCHAR(400),gross_earnings DECIMAL(14,2) NOT NULL DEFAULT 0,overtime_pay DECIMAL(12,2) NOT NULL DEFAULT 0,encashment_pay DECIMAL(12,2) NOT NULL DEFAULT 0,arrears_pay DECIMAL(12,2) NOT NULL DEFAULT 0,total_earnings DECIMAL(14,2) NOT NULL DEFAULT 0,total_deductions DECIMAL(14,2) NOT NULL DEFAULT 0,total_employer_contrib DECIMAL(14,2) NOT NULL DEFAULT 0,net_pay DECIMAL(14,2) NOT NULL DEFAULT 0,bank_snapshot_json TEXT,published_at VARCHAR(40),created_at VARCHAR(40) NOT NULL,updated_at VARCHAR(40) NOT NULL,UNIQUE(company_id,period,employee_id),FOREIGN KEY(company_id) REFERENCES companies(id),FOREIGN KEY(payroll_run_id) REFERENCES payroll_runs(id),FOREIGN KEY(employee_id) REFERENCES employees(id))',
    'CREATE INDEX IF NOT EXISTS payslips_run_lookup ON payslips(company_id,payroll_run_id)',
    'CREATE INDEX IF NOT EXISTS payslips_emp_lookup ON payslips(company_id,employee_id,period)'
  ]},
  {version:42,name:'session_metadata_and_payroll_export_templates',statements:[
    'ALTER TABLE sessions ADD COLUMN session_id VARCHAR(64)',
    'ALTER TABLE sessions ADD COLUMN created_at VARCHAR(40)',
    'ALTER TABLE sessions ADD COLUMN last_seen_at VARCHAR(40)',
    'ALTER TABLE sessions ADD COLUMN ip_address VARCHAR(80)',
    'ALTER TABLE sessions ADD COLUMN user_agent VARCHAR(240)',
    'CREATE UNIQUE INDEX IF NOT EXISTS sessions_public_id ON sessions(session_id)',
    "CREATE TABLE IF NOT EXISTS payroll_export_templates (id VARCHAR(64) PRIMARY KEY,company_id VARCHAR(64) NOT NULL,name VARCHAR(140) NOT NULL,vendor_preset VARCHAR(40) NOT NULL DEFAULT 'custom',delimiter VARCHAR(4) NOT NULL DEFAULT ',',include_header INTEGER NOT NULL DEFAULT 1,columns_json TEXT NOT NULL,created_at VARCHAR(40) NOT NULL,updated_at VARCHAR(40) NOT NULL,created_by VARCHAR(64) NOT NULL,UNIQUE(company_id,name),FOREIGN KEY(company_id) REFERENCES companies(id))"
  ],run:async q=>{
    const now=new Date().toISOString();
    const existing=await q('SELECT token_hash FROM sessions WHERE session_id IS NULL');
    for(const row of existing){
      await q('UPDATE sessions SET session_id=?,created_at=COALESCE(created_at,?),last_seen_at=COALESCE(last_seen_at,?) WHERE token_hash=?',[randomUUID(),now,now,row.token_hash]);
    }
  }},
  {version:43,name:'phase7_enterprise_suite',statements:[
    'ALTER TABLE sites ADD COLUMN latitude DECIMAL(10,6)',
    'ALTER TABLE sites ADD COLUMN longitude DECIMAL(10,6)',
    'ALTER TABLE sites ADD COLUMN require_geofence INTEGER NOT NULL DEFAULT 0',
    'ALTER TABLE punches ADD COLUMN latitude DECIMAL(10,6)',
    'ALTER TABLE punches ADD COLUMN longitude DECIMAL(10,6)',
    'ALTER TABLE punches ADD COLUMN accuracy_m INTEGER',
    'ALTER TABLE punches ADD COLUMN geofence_status VARCHAR(20)',
    'ALTER TABLE punches ADD COLUMN distance_m INTEGER',
    'ALTER TABLE employees ADD COLUMN kiosk_pin_hash VARCHAR(200)',
    "CREATE TABLE IF NOT EXISTS fnf_settlements (id VARCHAR(64) PRIMARY KEY,company_id VARCHAR(64) NOT NULL,employee_id VARCHAR(64) NOT NULL,separation_date VARCHAR(10) NOT NULL,worked_days DECIMAL(6,2) NOT NULL DEFAULT 0,calendar_days INTEGER NOT NULL DEFAULT 30,prorated_salary DECIMAL(14,2) NOT NULL DEFAULT 0,leave_encashment_days DECIMAL(6,2) NOT NULL DEFAULT 0,leave_encashment_amount DECIMAL(14,2) NOT NULL DEFAULT 0,gratuity_amount DECIMAL(14,2) NOT NULL DEFAULT 0,bonus_amount DECIMAL(14,2) NOT NULL DEFAULT 0,notice_recovery_days DECIMAL(6,2) NOT NULL DEFAULT 0,notice_recovery_amount DECIMAL(14,2) NOT NULL DEFAULT 0,other_deductions DECIMAL(14,2) NOT NULL DEFAULT 0,net_payable DECIMAL(14,2) NOT NULL DEFAULT 0,currency VARCHAR(12) NOT NULL DEFAULT 'INR',status VARCHAR(20) NOT NULL DEFAULT 'Draft',notes VARCHAR(500),created_by VARCHAR(64) NOT NULL,created_at VARCHAR(40) NOT NULL,approved_by VARCHAR(64),approved_at VARCHAR(40),FOREIGN KEY(company_id) REFERENCES companies(id),FOREIGN KEY(employee_id) REFERENCES employees(id))",
    "CREATE TABLE IF NOT EXISTS tax_declarations (id VARCHAR(64) PRIMARY KEY,company_id VARCHAR(64) NOT NULL,employee_id VARCHAR(64) NOT NULL,financial_year VARCHAR(16) NOT NULL,regime VARCHAR(12) NOT NULL DEFAULT 'new',sec_80c DECIMAL(12,2) NOT NULL DEFAULT 0,sec_80d DECIMAL(12,2) NOT NULL DEFAULT 0,hra_annual DECIMAL(12,2) NOT NULL DEFAULT 0,home_loan_interest DECIMAL(12,2) NOT NULL DEFAULT 0,nps_80ccd DECIMAL(12,2) NOT NULL DEFAULT 0,other_exemptions DECIMAL(12,2) NOT NULL DEFAULT 0,proof_reference VARCHAR(300),status VARCHAR(20) NOT NULL DEFAULT 'Submitted',review_note VARCHAR(500),submitted_at VARCHAR(40) NOT NULL,reviewed_by VARCHAR(64),reviewed_at VARCHAR(40),UNIQUE(company_id,employee_id,financial_year),FOREIGN KEY(company_id) REFERENCES companies(id),FOREIGN KEY(employee_id) REFERENCES employees(id))",
    "CREATE TABLE IF NOT EXISTS alert_channels (id VARCHAR(64) PRIMARY KEY,company_id VARCHAR(64) NOT NULL,name VARCHAR(120) NOT NULL,kind VARCHAR(20) NOT NULL,config_json TEXT NOT NULL,secret_hash VARCHAR(128),status VARCHAR(16) NOT NULL DEFAULT 'Active',created_by VARCHAR(64) NOT NULL,created_at VARCHAR(40) NOT NULL,updated_at VARCHAR(40) NOT NULL,UNIQUE(company_id,name),FOREIGN KEY(company_id) REFERENCES companies(id))",
    "CREATE TABLE IF NOT EXISTS alert_rules (id VARCHAR(64) PRIMARY KEY,company_id VARCHAR(64) NOT NULL,channel_id VARCHAR(64) NOT NULL,event_type VARCHAR(48) NOT NULL,enabled INTEGER NOT NULL DEFAULT 1,threshold_value INTEGER NOT NULL DEFAULT 1,recipients VARCHAR(400),last_run_at VARCHAR(40),created_by VARCHAR(64) NOT NULL,created_at VARCHAR(40) NOT NULL,FOREIGN KEY(company_id) REFERENCES companies(id),FOREIGN KEY(channel_id) REFERENCES alert_channels(id))",
    "CREATE TABLE IF NOT EXISTS alert_deliveries (id VARCHAR(64) PRIMARY KEY,company_id VARCHAR(64) NOT NULL,channel_id VARCHAR(64) NOT NULL,rule_id VARCHAR(64),event_type VARCHAR(48) NOT NULL,status VARCHAR(20) NOT NULL,detail VARCHAR(500),payload_summary VARCHAR(400),created_at VARCHAR(40) NOT NULL,FOREIGN KEY(company_id) REFERENCES companies(id),FOREIGN KEY(channel_id) REFERENCES alert_channels(id))",
    'CREATE INDEX IF NOT EXISTS alert_deliveries_lookup ON alert_deliveries(company_id,created_at)',
    'CREATE TABLE IF NOT EXISTS user_mfa (user_id VARCHAR(64) PRIMARY KEY,company_id VARCHAR(64) NOT NULL,secret_base32 VARCHAR(128) NOT NULL,enabled INTEGER NOT NULL DEFAULT 0,recovery_hashes_json TEXT,enrolled_at VARCHAR(40),updated_at VARCHAR(40) NOT NULL,FOREIGN KEY(user_id) REFERENCES users(id),FOREIGN KEY(company_id) REFERENCES companies(id))',
    'CREATE TABLE IF NOT EXISTS company_security_policies (company_id VARCHAR(64) PRIMARY KEY,require_admin_mfa INTEGER NOT NULL DEFAULT 0,require_all_mfa INTEGER NOT NULL DEFAULT 0,updated_at VARCHAR(40) NOT NULL,updated_by VARCHAR(64) NOT NULL,FOREIGN KEY(company_id) REFERENCES companies(id))',
    "CREATE TABLE IF NOT EXISTS company_ip_allowlist (id VARCHAR(64) PRIMARY KEY,company_id VARCHAR(64) NOT NULL,label VARCHAR(120) NOT NULL,cidr_or_ip VARCHAR(80) NOT NULL,status VARCHAR(16) NOT NULL DEFAULT 'Active',created_by VARCHAR(64) NOT NULL,created_at VARCHAR(40) NOT NULL,FOREIGN KEY(company_id) REFERENCES companies(id))",
    "CREATE TABLE IF NOT EXISTS approval_delegations (id VARCHAR(64) PRIMARY KEY,company_id VARCHAR(64) NOT NULL,manager_employee_id VARCHAR(64) NOT NULL,delegate_employee_id VARCHAR(64) NOT NULL,start_date VARCHAR(10) NOT NULL,end_date VARCHAR(10) NOT NULL,reason VARCHAR(400),status VARCHAR(16) NOT NULL DEFAULT 'Active',created_by VARCHAR(64) NOT NULL,created_at VARCHAR(40) NOT NULL,FOREIGN KEY(company_id) REFERENCES companies(id),FOREIGN KEY(manager_employee_id) REFERENCES employees(id),FOREIGN KEY(delegate_employee_id) REFERENCES employees(id))",
    'CREATE INDEX IF NOT EXISTS approval_delegations_active ON approval_delegations(company_id,delegate_employee_id,status,start_date,end_date)'
  ]},
  {version:44,name:'modular_controls_mfa_policy_and_full_day_regularization',statements:[
    "ALTER TABLE users ADD COLUMN mfa_policy VARCHAR(16) NOT NULL DEFAULT 'inherit'",
    "ALTER TABLE regularization_requests ADD COLUMN request_mode VARCHAR(16) NOT NULL DEFAULT 'single'",
    'ALTER TABLE regularization_requests ADD COLUMN pair_out_at VARCHAR(40)',
    'ALTER TABLE regularization_requests ADD COLUMN pair_out_punch_id VARCHAR(64)',
    "ALTER TABLE regularization_requests ADD COLUMN category VARCHAR(32) NOT NULL DEFAULT 'forgot_punch'",
    'ALTER TABLE regularization_requests ADD COLUMN location_note VARCHAR(200)'
  ]},
  {version:45,name:'employee_dob_code_series_and_pf_calculation_basis',statements:[
    'ALTER TABLE employees ADD COLUMN first_name VARCHAR(80)',
    'ALTER TABLE employees ADD COLUMN last_name VARCHAR(80)',
    'ALTER TABLE employees ADD COLUMN date_of_birth VARCHAR(10)',
    "ALTER TABLE companies ADD COLUMN emp_code_prefix VARCHAR(32) NOT NULL DEFAULT 'EMP-'",
    'ALTER TABLE companies ADD COLUMN emp_code_next INTEGER NOT NULL DEFAULT 1001',
    'ALTER TABLE companies ADD COLUMN emp_code_padding INTEGER NOT NULL DEFAULT 4',
    "ALTER TABLE companies ADD COLUMN pf_calculation_basis VARCHAR(24) NOT NULL DEFAULT 'statutory_ceiling'",
    'ALTER TABLE companies ADD COLUMN pf_wage_ceiling INTEGER NOT NULL DEFAULT 15000',
    "ALTER TABLE employee_salary_structures ADD COLUMN pf_basis VARCHAR(24) NOT NULL DEFAULT 'inherit'"
  ]},
  {version:46,name:'enterprise_suite_selfie_docs_expenses_loans_helpdesk_rotation',statements:[
    'ALTER TABLE sites ADD COLUMN require_selfie INTEGER NOT NULL DEFAULT 0',
    'ALTER TABLE punches ADD COLUMN selfie_data TEXT',
    "CREATE TABLE IF NOT EXISTS company_announcements (id VARCHAR(64) PRIMARY KEY,company_id VARCHAR(64) NOT NULL,title VARCHAR(180) NOT NULL,body TEXT NOT NULL,category VARCHAR(40) NOT NULL DEFAULT 'HR Update',priority VARCHAR(16) NOT NULL DEFAULT 'Normal',site_id VARCHAR(64),pinned INTEGER NOT NULL DEFAULT 0,expires_at VARCHAR(10),status VARCHAR(16) NOT NULL DEFAULT 'Active',created_by VARCHAR(64) NOT NULL,created_at VARCHAR(40) NOT NULL,FOREIGN KEY(company_id) REFERENCES companies(id))",
    'CREATE INDEX IF NOT EXISTS announcements_company_idx ON company_announcements(company_id,status,pinned,created_at)',
    "CREATE TABLE IF NOT EXISTS employee_documents (id VARCHAR(64) PRIMARY KEY,company_id VARCHAR(64) NOT NULL,employee_id VARCHAR(64) NOT NULL,category VARCHAR(40) NOT NULL,title VARCHAR(160) NOT NULL,doc_number VARCHAR(80),file_name VARCHAR(200),mime_type VARCHAR(80),file_data TEXT,status VARCHAR(20) NOT NULL DEFAULT 'Pending',review_note VARCHAR(300),uploaded_by VARCHAR(64) NOT NULL,reviewed_by VARCHAR(64),reviewed_at VARCHAR(40),created_at VARCHAR(40) NOT NULL,FOREIGN KEY(company_id) REFERENCES companies(id),FOREIGN KEY(employee_id) REFERENCES employees(id))",
    'CREATE INDEX IF NOT EXISTS emp_docs_company_emp_idx ON employee_documents(company_id,employee_id,created_at)',
    "CREATE TABLE IF NOT EXISTS expense_claims (id VARCHAR(64) PRIMARY KEY,company_id VARCHAR(64) NOT NULL,employee_id VARCHAR(64) NOT NULL,claim_date VARCHAR(10) NOT NULL,category VARCHAR(40) NOT NULL,merchant VARCHAR(140) NOT NULL,amount DECIMAL(12,2) NOT NULL,currency VARCHAR(8) NOT NULL DEFAULT 'INR',description VARCHAR(500) NOT NULL,receipt_name VARCHAR(200),receipt_mime VARCHAR(80),receipt_data TEXT,status VARCHAR(24) NOT NULL DEFAULT 'Pending',manager_note VARCHAR(300),finance_note VARCHAR(300),reviewed_by VARCHAR(64),reviewed_at VARCHAR(40),paid_in_run_id VARCHAR(64),created_at VARCHAR(40) NOT NULL,FOREIGN KEY(company_id) REFERENCES companies(id),FOREIGN KEY(employee_id) REFERENCES employees(id))",
    'CREATE INDEX IF NOT EXISTS expenses_company_status_idx ON expense_claims(company_id,status,claim_date)',
    "CREATE TABLE IF NOT EXISTS employee_loans (id VARCHAR(64) PRIMARY KEY,company_id VARCHAR(64) NOT NULL,employee_id VARCHAR(64) NOT NULL,loan_type VARCHAR(32) NOT NULL DEFAULT 'Salary Advance',principal_amount DECIMAL(12,2) NOT NULL,emi_amount DECIMAL(12,2) NOT NULL,total_installments INTEGER NOT NULL,paid_installments INTEGER NOT NULL DEFAULT 0,remaining_balance DECIMAL(12,2) NOT NULL,start_period VARCHAR(7) NOT NULL,status VARCHAR(24) NOT NULL DEFAULT 'Pending',reason VARCHAR(400) NOT NULL,decision_note VARCHAR(300),approved_by VARCHAR(64),approved_at VARCHAR(40),created_at VARCHAR(40) NOT NULL,FOREIGN KEY(company_id) REFERENCES companies(id),FOREIGN KEY(employee_id) REFERENCES employees(id))",
    'CREATE INDEX IF NOT EXISTS loans_company_emp_idx ON employee_loans(company_id,employee_id,status)',
    "CREATE TABLE IF NOT EXISTS helpdesk_tickets (id VARCHAR(64) PRIMARY KEY,company_id VARCHAR(64) NOT NULL,ticket_number VARCHAR(32) NOT NULL,employee_id VARCHAR(64) NOT NULL,category VARCHAR(40) NOT NULL,priority VARCHAR(16) NOT NULL DEFAULT 'Normal',subject VARCHAR(180) NOT NULL,description TEXT NOT NULL,status VARCHAR(24) NOT NULL DEFAULT 'Open',assigned_to VARCHAR(64),resolution_note VARCHAR(500),created_at VARCHAR(40) NOT NULL,updated_at VARCHAR(40) NOT NULL,resolved_at VARCHAR(40),FOREIGN KEY(company_id) REFERENCES companies(id),FOREIGN KEY(employee_id) REFERENCES employees(id))",
    'CREATE INDEX IF NOT EXISTS helpdesk_company_status_idx ON helpdesk_tickets(company_id,status,created_at)',
    'CREATE TABLE IF NOT EXISTS helpdesk_comments (id VARCHAR(64) PRIMARY KEY,company_id VARCHAR(64) NOT NULL,ticket_id VARCHAR(64) NOT NULL,author_id VARCHAR(64) NOT NULL,author_name VARCHAR(120) NOT NULL,is_internal INTEGER NOT NULL DEFAULT 0,body TEXT NOT NULL,created_at VARCHAR(40) NOT NULL,FOREIGN KEY(company_id) REFERENCES companies(id),FOREIGN KEY(ticket_id) REFERENCES helpdesk_tickets(id))',
    'CREATE INDEX IF NOT EXISTS helpdesk_comments_ticket_idx ON helpdesk_comments(company_id,ticket_id,created_at)',
    "CREATE TABLE IF NOT EXISTS shift_rotation_rules (id VARCHAR(64) PRIMARY KEY,company_id VARCHAR(64) NOT NULL,name VARCHAR(120) NOT NULL,shift_sequence_json TEXT NOT NULL,cadence_days INTEGER NOT NULL DEFAULT 7,status VARCHAR(16) NOT NULL DEFAULT 'Active',created_by VARCHAR(64) NOT NULL,created_at VARCHAR(40) NOT NULL,FOREIGN KEY(company_id) REFERENCES companies(id))",
    "CREATE TABLE IF NOT EXISTS overtime_approvals (id VARCHAR(64) PRIMARY KEY,company_id VARCHAR(64) NOT NULL,employee_id VARCHAR(64) NOT NULL,work_date VARCHAR(10) NOT NULL,recorded_ot_minutes INTEGER NOT NULL,approved_ot_minutes INTEGER NOT NULL DEFAULT 0,multiplier DECIMAL(4,2) NOT NULL DEFAULT 1.5,status VARCHAR(20) NOT NULL DEFAULT 'Pending',reason VARCHAR(400),reviewer_id VARCHAR(64),review_note VARCHAR(400),reviewed_at VARCHAR(40),created_at VARCHAR(40) NOT NULL,UNIQUE(company_id,employee_id,work_date),FOREIGN KEY(company_id) REFERENCES companies(id),FOREIGN KEY(employee_id) REFERENCES employees(id))"
  ]},
  {version:47,name:'multi_item_expense_claims',statements:[
    'ALTER TABLE expense_claims ADD COLUMN title VARCHAR(160)',
    "CREATE TABLE IF NOT EXISTS expense_claim_items (id VARCHAR(64) PRIMARY KEY,company_id VARCHAR(64) NOT NULL,claim_id VARCHAR(64) NOT NULL,item_date VARCHAR(10) NOT NULL,category VARCHAR(40) NOT NULL,merchant VARCHAR(140) NOT NULL,amount DECIMAL(12,2) NOT NULL,description VARCHAR(400) NOT NULL,receipt_name VARCHAR(200),receipt_mime VARCHAR(80),receipt_data TEXT,sort_order INTEGER NOT NULL DEFAULT 0,FOREIGN KEY(company_id) REFERENCES companies(id),FOREIGN KEY(claim_id) REFERENCES expense_claims(id))",
    'CREATE INDEX IF NOT EXISTS expense_items_claim_idx ON expense_claim_items(company_id,claim_id,sort_order)'
  ]},
  {version:48,name:'enterprise_workflows_assets_allowances_offline',statements:[
    'ALTER TABLE shift_masters ADD COLUMN shift_allowance DECIMAL(10,2) NOT NULL DEFAULT 0',
    'ALTER TABLE shift_masters ADD COLUMN allowance_label VARCHAR(80)',
    'ALTER TABLE payslips ADD COLUMN shift_allowance_pay DECIMAL(12,2) NOT NULL DEFAULT 0',
    'ALTER TABLE payslips ADD COLUMN shift_allowance_days INTEGER NOT NULL DEFAULT 0',
    "CREATE TABLE IF NOT EXISTS approval_workflow_rules (id VARCHAR(64) PRIMARY KEY,company_id VARCHAR(64) NOT NULL,domain VARCHAR(32) NOT NULL,name VARCHAR(120) NOT NULL,threshold_value DECIMAL(12,2) NOT NULL DEFAULT 0,l2_role VARCHAR(32) NOT NULL DEFAULT 'hr_admin',sla_hours INTEGER NOT NULL DEFAULT 48,auto_escalate INTEGER NOT NULL DEFAULT 1,enabled INTEGER NOT NULL DEFAULT 1,updated_by VARCHAR(64),updated_at VARCHAR(40) NOT NULL,UNIQUE(company_id,domain),FOREIGN KEY(company_id) REFERENCES companies(id))",
    "ALTER TABLE expense_claims ADD COLUMN approval_stage VARCHAR(24) NOT NULL DEFAULT 'L1'",
    'ALTER TABLE expense_claims ADD COLUMN l1_approved_by VARCHAR(64)',
    'ALTER TABLE expense_claims ADD COLUMN l1_approved_at VARCHAR(40)',
    'ALTER TABLE expense_claims ADD COLUMN requires_l2 INTEGER NOT NULL DEFAULT 0',
    'ALTER TABLE expense_claims ADD COLUMN escalated_at VARCHAR(40)',
    "ALTER TABLE leave_requests ADD COLUMN approval_stage VARCHAR(24) NOT NULL DEFAULT 'L1'",
    'ALTER TABLE leave_requests ADD COLUMN l1_approved_by VARCHAR(64)',
    'ALTER TABLE leave_requests ADD COLUMN l1_approved_at VARCHAR(40)',
    'ALTER TABLE leave_requests ADD COLUMN requires_l2 INTEGER NOT NULL DEFAULT 0',
    'ALTER TABLE leave_requests ADD COLUMN escalated_at VARCHAR(40)',
    "ALTER TABLE employee_loans ADD COLUMN approval_stage VARCHAR(24) NOT NULL DEFAULT 'L1'",
    'ALTER TABLE employee_loans ADD COLUMN l1_approved_by VARCHAR(64)',
    'ALTER TABLE employee_loans ADD COLUMN l1_approved_at VARCHAR(40)',
    'ALTER TABLE employee_loans ADD COLUMN requires_l2 INTEGER NOT NULL DEFAULT 0',
    'ALTER TABLE employee_loans ADD COLUMN escalated_at VARCHAR(40)',
    "CREATE TABLE IF NOT EXISTS company_assets (id VARCHAR(64) PRIMARY KEY,company_id VARCHAR(64) NOT NULL,asset_tag VARCHAR(64) NOT NULL,category VARCHAR(40) NOT NULL,name VARCHAR(140) NOT NULL,serial_number VARCHAR(100),purchase_date VARCHAR(10),purchase_value DECIMAL(12,2) NOT NULL DEFAULT 0,condition_status VARCHAR(24) NOT NULL DEFAULT 'Good',status VARCHAR(24) NOT NULL DEFAULT 'Available',assigned_employee_id VARCHAR(64),assigned_at VARCHAR(40),returned_at VARCHAR(40),return_condition VARCHAR(24),return_note VARCHAR(300),notes VARCHAR(500),created_by VARCHAR(64),created_at VARCHAR(40) NOT NULL,updated_at VARCHAR(40) NOT NULL,UNIQUE(company_id,asset_tag),FOREIGN KEY(company_id) REFERENCES companies(id))",
    'CREATE INDEX IF NOT EXISTS assets_company_emp_idx ON company_assets(company_id,assigned_employee_id,status)',
    'CREATE TABLE IF NOT EXISTS asset_events (id VARCHAR(64) PRIMARY KEY,company_id VARCHAR(64) NOT NULL,asset_id VARCHAR(64) NOT NULL,employee_id VARCHAR(64),event_type VARCHAR(24) NOT NULL,condition_status VARCHAR(24),note VARCHAR(400),actor_id VARCHAR(64),occurred_at VARCHAR(40) NOT NULL,FOREIGN KEY(company_id) REFERENCES companies(id),FOREIGN KEY(asset_id) REFERENCES company_assets(id))',
    'CREATE INDEX IF NOT EXISTS asset_events_asset_idx ON asset_events(company_id,asset_id,occurred_at)',
    'ALTER TABLE punches ADD COLUMN client_event_id VARCHAR(80)',
    'ALTER TABLE punches ADD COLUMN offline_queued INTEGER NOT NULL DEFAULT 0',
    'ALTER TABLE punches ADD COLUMN synced_at VARCHAR(40)',
    'ALTER TABLE punches ADD COLUMN location_note VARCHAR(200)',
    'CREATE INDEX IF NOT EXISTS punches_client_evt_idx ON punches(company_id,employee_id,client_event_id)'
  ]},
  {version:49,name:'compensation_revisions_and_settlements',statements:[
    "CREATE TABLE IF NOT EXISTS compensation_revisions (id VARCHAR(64) PRIMARY KEY,company_id VARCHAR(64) NOT NULL,employee_id VARCHAR(64) NOT NULL,cycle_name VARCHAR(120),current_structure_id VARCHAR(64),template_id VARCHAR(64),current_annual_ctc DECIMAL(14,2) NOT NULL DEFAULT 0,current_monthly_gross DECIMAL(12,2) NOT NULL DEFAULT 0,proposed_annual_ctc DECIMAL(14,2) NOT NULL,proposed_monthly_gross DECIMAL(12,2) NOT NULL,increment_pct DECIMAL(8,2) NOT NULL DEFAULT 0,increment_amount DECIMAL(14,2) NOT NULL DEFAULT 0,effective_from VARCHAR(10) NOT NULL,revision_reason VARCHAR(64) NOT NULL,internal_notes VARCHAR(600),proposed_components_json TEXT NOT NULL,status VARCHAR(32) NOT NULL DEFAULT 'Draft',approval_chain VARCHAR(64) NOT NULL DEFAULT 'manager_hr_finance',current_stage VARCHAR(32) NOT NULL DEFAULT 'Draft',budget_cap_pct DECIMAL(6,2),submitted_by VARCHAR(64),submitted_at VARCHAR(40),manager_approved_by VARCHAR(64),manager_approved_at VARCHAR(40),hr_approved_by VARCHAR(64),hr_approved_at VARCHAR(40),finance_approved_by VARCHAR(64),finance_approved_at VARCHAR(40),published_by VARCHAR(64),published_at VARCHAR(40),new_structure_id VARCHAR(64),letter_doc_id VARCHAR(64),decision_comment VARCHAR(500),created_by VARCHAR(64) NOT NULL,created_at VARCHAR(40) NOT NULL,updated_at VARCHAR(40) NOT NULL,FOREIGN KEY(company_id) REFERENCES companies(id),FOREIGN KEY(employee_id) REFERENCES employees(id))",
    'CREATE INDEX IF NOT EXISTS comp_rev_company_status_idx ON compensation_revisions(company_id,status,effective_from)',
    'CREATE INDEX IF NOT EXISTS comp_rev_company_emp_idx ON compensation_revisions(company_id,employee_id,created_at)',
    "CREATE TABLE IF NOT EXISTS compensation_arrears_queue (id VARCHAR(64) PRIMARY KEY,company_id VARCHAR(64) NOT NULL,employee_id VARCHAR(64) NOT NULL,revision_id VARCHAR(64) NOT NULL,source_period VARCHAR(7) NOT NULL,earnings_delta DECIMAL(12,2) NOT NULL DEFAULT 0,pf_delta DECIMAL(12,2) NOT NULL DEFAULT 0,tds_delta DECIMAL(12,2) NOT NULL DEFAULT 0,net_delta DECIMAL(12,2) NOT NULL DEFAULT 0,status VARCHAR(24) NOT NULL DEFAULT 'Queued',applied_in_run_id VARCHAR(64),created_at VARCHAR(40) NOT NULL,applied_at VARCHAR(40),FOREIGN KEY(company_id) REFERENCES companies(id),FOREIGN KEY(employee_id) REFERENCES employees(id),FOREIGN KEY(revision_id) REFERENCES compensation_revisions(id))",
    'CREATE INDEX IF NOT EXISTS comp_arr_company_emp_idx ON compensation_arrears_queue(company_id,employee_id,status)',
    "ALTER TABLE expense_claims ADD COLUMN payout_mode VARCHAR(20) NOT NULL DEFAULT 'payroll'",
    'ALTER TABLE expense_claims ADD COLUMN payout_reference VARCHAR(120)',
    'ALTER TABLE expense_claims ADD COLUMN disallowed_reason VARCHAR(400)',
    'ALTER TABLE employee_loans ADD COLUMN manager_approved_by VARCHAR(64)',
    'ALTER TABLE employee_loans ADD COLUMN manager_approved_at VARCHAR(40)',
    'ALTER TABLE employee_loans ADD COLUMN hr_approved_by VARCHAR(64)',
    'ALTER TABLE employee_loans ADD COLUMN hr_approved_at VARCHAR(40)',
    'ALTER TABLE employee_loans ADD COLUMN paused_at VARCHAR(40)',
    'ALTER TABLE employee_loans ADD COLUMN pause_reason VARCHAR(300)',
    'ALTER TABLE employee_loans ADD COLUMN foreclosed_at VARCHAR(40)',
    'ALTER TABLE employee_loans ADD COLUMN foreclosure_note VARCHAR(300)'
  ]},
  {version:50,name:'lifecycle_offboarding_policies_and_monitors',statements:[
    "CREATE TABLE IF NOT EXISTS offboarding_cases (id VARCHAR(64) PRIMARY KEY,company_id VARCHAR(64) NOT NULL,employee_id VARCHAR(64) NOT NULL,exit_type VARCHAR(32) NOT NULL DEFAULT 'Resignation',initiated_by_source VARCHAR(24) NOT NULL DEFAULT 'HR',resignation_date VARCHAR(10) NOT NULL,last_working_day VARCHAR(10) NOT NULL,notice_period_days INTEGER NOT NULL DEFAULT 30,reason VARCHAR(500),status VARCHAR(24) NOT NULL DEFAULT 'Initiated',access_revoked INTEGER NOT NULL DEFAULT 0,access_revoked_at VARCHAR(40),access_revoked_by VARCHAR(64),loans_cleared INTEGER NOT NULL DEFAULT 0,fnf_settlement_id VARCHAR(64),relieving_doc_id VARCHAR(64),completed_at VARCHAR(40),completed_by VARCHAR(64),created_by VARCHAR(64) NOT NULL,created_at VARCHAR(40) NOT NULL,updated_at VARCHAR(40) NOT NULL,FOREIGN KEY(company_id) REFERENCES companies(id),FOREIGN KEY(employee_id) REFERENCES employees(id))",
    'CREATE INDEX IF NOT EXISTS offboarding_company_status_idx ON offboarding_cases(company_id,status,last_working_day)',
    'CREATE INDEX IF NOT EXISTS offboarding_company_emp_idx ON offboarding_cases(company_id,employee_id,created_at)',
    "CREATE TABLE IF NOT EXISTS offboarding_tasks (id VARCHAR(64) PRIMARY KEY,company_id VARCHAR(64) NOT NULL,case_id VARCHAR(64) NOT NULL,department VARCHAR(40) NOT NULL,title VARCHAR(180) NOT NULL,auto_check_key VARCHAR(40),status VARCHAR(20) NOT NULL DEFAULT 'Pending',note VARCHAR(400),cleared_by VARCHAR(64),cleared_at VARCHAR(40),created_at VARCHAR(40) NOT NULL,FOREIGN KEY(company_id) REFERENCES companies(id),FOREIGN KEY(case_id) REFERENCES offboarding_cases(id))",
    'CREATE INDEX IF NOT EXISTS offboarding_tasks_case_idx ON offboarding_tasks(company_id,case_id)',
    "CREATE TABLE IF NOT EXISTS company_policies (id VARCHAR(64) PRIMARY KEY,company_id VARCHAR(64) NOT NULL,title VARCHAR(180) NOT NULL,category VARCHAR(48) NOT NULL DEFAULT 'Handbook',version VARCHAR(24) NOT NULL DEFAULT '1.0',summary VARCHAR(400),content TEXT NOT NULL,effective_date VARCHAR(10) NOT NULL,mandatory INTEGER NOT NULL DEFAULT 1,applies_to VARCHAR(24) NOT NULL DEFAULT 'All',status VARCHAR(20) NOT NULL DEFAULT 'Active',created_by VARCHAR(64) NOT NULL,created_at VARCHAR(40) NOT NULL,updated_at VARCHAR(40) NOT NULL,FOREIGN KEY(company_id) REFERENCES companies(id))",
    'CREATE INDEX IF NOT EXISTS policies_company_status_idx ON company_policies(company_id,status,effective_date)',
    "CREATE TABLE IF NOT EXISTS policy_acknowledgements (id VARCHAR(64) PRIMARY KEY,company_id VARCHAR(64) NOT NULL,policy_id VARCHAR(64) NOT NULL,policy_version VARCHAR(24) NOT NULL,employee_id VARCHAR(64) NOT NULL,user_id VARCHAR(64) NOT NULL,signed_name VARCHAR(150) NOT NULL,ip_address VARCHAR(80),user_agent VARCHAR(240),acknowledged_at VARCHAR(40) NOT NULL,UNIQUE(company_id,policy_id,policy_version,employee_id),FOREIGN KEY(company_id) REFERENCES companies(id),FOREIGN KEY(policy_id) REFERENCES company_policies(id),FOREIGN KEY(employee_id) REFERENCES employees(id))",
    'CREATE INDEX IF NOT EXISTS policy_acks_emp_idx ON policy_acknowledgements(company_id,employee_id,acknowledged_at)',
    "CREATE TABLE IF NOT EXISTS preboarding_items (id VARCHAR(64) PRIMARY KEY,company_id VARCHAR(64) NOT NULL,employee_id VARCHAR(64) NOT NULL,stage VARCHAR(24) NOT NULL DEFAULT 'Pre-Joining',category VARCHAR(40) NOT NULL,title VARCHAR(180) NOT NULL,required INTEGER NOT NULL DEFAULT 1,status VARCHAR(20) NOT NULL DEFAULT 'Pending',employee_note VARCHAR(300),hr_note VARCHAR(300),completed_at VARCHAR(40),verified_by VARCHAR(64),verified_at VARCHAR(40),created_at VARCHAR(40) NOT NULL,FOREIGN KEY(company_id) REFERENCES companies(id),FOREIGN KEY(employee_id) REFERENCES employees(id))",
    'CREATE INDEX IF NOT EXISTS preboarding_company_emp_idx ON preboarding_items(company_id,employee_id,stage)',
    "CREATE TABLE IF NOT EXISTS kiosk_heartbeats (id VARCHAR(64) PRIMARY KEY,company_id VARCHAR(64) NOT NULL,site_id VARCHAR(64) NOT NULL,terminal_label VARCHAR(120) NOT NULL DEFAULT 'Main Kiosk',last_seen_at VARCHAR(40) NOT NULL,status VARCHAR(20) NOT NULL DEFAULT 'Online',user_agent VARCHAR(240),UNIQUE(company_id,site_id,terminal_label),FOREIGN KEY(company_id) REFERENCES companies(id),FOREIGN KEY(site_id) REFERENCES sites(id))",
    'CREATE INDEX IF NOT EXISTS kiosk_hb_company_idx ON kiosk_heartbeats(company_id,last_seen_at)',
    "CREATE TABLE IF NOT EXISTS alert_scheduler_config (company_id VARCHAR(64) PRIMARY KEY,digest_enabled INTEGER NOT NULL DEFAULT 0,digest_hour_utc INTEGER NOT NULL DEFAULT 4,digest_weekdays_only INTEGER NOT NULL DEFAULT 1,sla_threshold_hours INTEGER NOT NULL DEFAULT 48,last_digest_run_at VARCHAR(40),device_monitor_enabled INTEGER NOT NULL DEFAULT 0,device_offline_minutes INTEGER NOT NULL DEFAULT 60,kiosk_offline_minutes INTEGER NOT NULL DEFAULT 30,last_device_check_at VARCHAR(40),updated_by VARCHAR(64),updated_at VARCHAR(40) NOT NULL,FOREIGN KEY(company_id) REFERENCES companies(id))"
  ]},
  {version:51,name:'multi_vendor_hardware_provisioning',statements:[
    "ALTER TABLE devices ADD COLUMN connection_method VARCHAR(32) NOT NULL DEFAULT 'rest_api'",
    'ALTER TABLE devices ADD COLUMN serial_number VARCHAR(100)',
    'ALTER TABLE devices ADD COLUMN model_name VARCHAR(100)',
    "ALTER TABLE devices ADD COLUMN tz_offset VARCHAR(12) NOT NULL DEFAULT '+05:30'",
    'ALTER TABLE devices ADD COLUMN connection_config_json TEXT',
    'CREATE INDEX IF NOT EXISTS devices_company_sn_idx ON devices(company_id,serial_number)'
  ]},
  {version:52,name:'enterprise_imports_shifts_contractors_accruals_compliance',statements:[
    "CREATE TABLE IF NOT EXISTS password_reset_tokens (id VARCHAR(64) PRIMARY KEY,company_id VARCHAR(64) NOT NULL,user_id VARCHAR(64) NOT NULL,token_hash VARCHAR(128) NOT NULL UNIQUE,expires_at VARCHAR(40) NOT NULL,used_at VARCHAR(40),created_at VARCHAR(40) NOT NULL,FOREIGN KEY(company_id) REFERENCES companies(id),FOREIGN KEY(user_id) REFERENCES users(id))",
    'CREATE INDEX IF NOT EXISTS pwd_reset_user_idx ON password_reset_tokens(user_id,expires_at)',
    "CREATE TABLE IF NOT EXISTS backup_schedules (company_id VARCHAR(64) PRIMARY KEY,enabled INTEGER NOT NULL DEFAULT 0,cadence VARCHAR(16) NOT NULL DEFAULT 'daily',retention_days INTEGER NOT NULL DEFAULT 30,notify_email VARCHAR(200),last_run_at VARCHAR(40),last_verified_restore_at VARCHAR(40),last_checksum VARCHAR(128),updated_by VARCHAR(64),updated_at VARCHAR(40) NOT NULL,FOREIGN KEY(company_id) REFERENCES companies(id))",
    'ALTER TABLE shift_masters ADD COLUMN auto_detect_enabled INTEGER NOT NULL DEFAULT 1',
    'ALTER TABLE shift_masters ADD COLUMN auto_detect_window_minutes INTEGER NOT NULL DEFAULT 120',
    "CREATE TABLE IF NOT EXISTS overtime_policies (company_id VARCHAR(64) PRIMARY KEY,require_pre_approval INTEGER NOT NULL DEFAULT 1,daily_cap_minutes INTEGER NOT NULL DEFAULT 240,monthly_cap_minutes INTEGER NOT NULL DEFAULT 3000,default_multiplier DECIMAL(4,2) NOT NULL DEFAULT 1.5,updated_by VARCHAR(64),updated_at VARCHAR(40) NOT NULL,FOREIGN KEY(company_id) REFERENCES companies(id))",
    "CREATE TABLE IF NOT EXISTS contractor_vendors (id VARCHAR(64) PRIMARY KEY,company_id VARCHAR(64) NOT NULL,code VARCHAR(40) NOT NULL,name VARCHAR(160) NOT NULL,license_number VARCHAR(80),contact_name VARCHAR(120),contact_phone VARCHAR(40),contact_email VARCHAR(160),site_id VARCHAR(64),status VARCHAR(20) NOT NULL DEFAULT 'Active',created_by VARCHAR(64),created_at VARCHAR(40) NOT NULL,UNIQUE(company_id,code),FOREIGN KEY(company_id) REFERENCES companies(id))",
    "CREATE TABLE IF NOT EXISTS contractor_workers (id VARCHAR(64) PRIMARY KEY,company_id VARCHAR(64) NOT NULL,vendor_id VARCHAR(64) NOT NULL,gate_pass_number VARCHAR(40) NOT NULL,display_name VARCHAR(160) NOT NULL,skill_category VARCHAR(60) NOT NULL DEFAULT 'Skilled',daily_rate DECIMAL(10,2) NOT NULL DEFAULT 0,site_id VARCHAR(64),shift_master_id VARCHAR(64),valid_until VARCHAR(10),status VARCHAR(20) NOT NULL DEFAULT 'Active',created_by VARCHAR(64),created_at VARCHAR(40) NOT NULL,UNIQUE(company_id,gate_pass_number),FOREIGN KEY(company_id) REFERENCES companies(id),FOREIGN KEY(vendor_id) REFERENCES contractor_vendors(id))",
    'CREATE INDEX IF NOT EXISTS contractor_workers_company_idx ON contractor_workers(company_id,vendor_id,status)',
    "CREATE TABLE IF NOT EXISTS contractor_muster_logs (id VARCHAR(64) PRIMARY KEY,company_id VARCHAR(64) NOT NULL,worker_id VARCHAR(64) NOT NULL,vendor_id VARCHAR(64) NOT NULL,site_id VARCHAR(64),work_date VARCHAR(10) NOT NULL,in_time VARCHAR(8),out_time VARCHAR(8),hours_worked DECIMAL(5,2) NOT NULL DEFAULT 8,status VARCHAR(20) NOT NULL DEFAULT 'Present',notes VARCHAR(300),logged_by VARCHAR(64),created_at VARCHAR(40) NOT NULL,UNIQUE(company_id,worker_id,work_date),FOREIGN KEY(company_id) REFERENCES companies(id),FOREIGN KEY(worker_id) REFERENCES contractor_workers(id))",
    'CREATE INDEX IF NOT EXISTS contractor_muster_date_idx ON contractor_muster_logs(company_id,work_date,vendor_id)',
    "CREATE TABLE IF NOT EXISTS leave_accrual_rules (id VARCHAR(64) PRIMARY KEY,company_id VARCHAR(64) NOT NULL,leave_type_id VARCHAR(64) NOT NULL,cadence VARCHAR(20) NOT NULL DEFAULT 'monthly',credit_days DECIMAL(6,2) NOT NULL DEFAULT 1.5,max_balance DECIMAL(6,2) NOT NULL DEFAULT 30,carry_forward_cap DECIMAL(6,2) NOT NULL DEFAULT 15,lapse_excess INTEGER NOT NULL DEFAULT 1,enabled INTEGER NOT NULL DEFAULT 1,updated_by VARCHAR(64),updated_at VARCHAR(40) NOT NULL,UNIQUE(company_id,leave_type_id),FOREIGN KEY(company_id) REFERENCES companies(id),FOREIGN KEY(leave_type_id) REFERENCES leave_types(id))",
    "CREATE TABLE IF NOT EXISTS leave_accrual_runs (id VARCHAR(64) PRIMARY KEY,company_id VARCHAR(64) NOT NULL,run_kind VARCHAR(24) NOT NULL,period_key VARCHAR(20) NOT NULL,leave_type_id VARCHAR(64) NOT NULL,employees_processed INTEGER NOT NULL DEFAULT 0,total_days_credited DECIMAL(10,2) NOT NULL DEFAULT 0,total_days_lapsed DECIMAL(10,2) NOT NULL DEFAULT 0,executed_by VARCHAR(64) NOT NULL,executed_at VARCHAR(40) NOT NULL,UNIQUE(company_id,run_kind,period_key,leave_type_id),FOREIGN KEY(company_id) REFERENCES companies(id),FOREIGN KEY(leave_type_id) REFERENCES leave_types(id))",
    "CREATE TABLE IF NOT EXISTS lwf_state_configs (company_id VARCHAR(64) PRIMARY KEY,state_code VARCHAR(16) NOT NULL DEFAULT 'KA',employee_contribution DECIMAL(8,2) NOT NULL DEFAULT 20,employer_contribution DECIMAL(8,2) NOT NULL DEFAULT 40,frequency VARCHAR(20) NOT NULL DEFAULT 'annual',bonus_pct DECIMAL(5,2) NOT NULL DEFAULT 8.33,bonus_wage_ceiling DECIMAL(10,2) NOT NULL DEFAULT 21000,updated_by VARCHAR(64),updated_at VARCHAR(40) NOT NULL,FOREIGN KEY(company_id) REFERENCES companies(id))"
  ]},
  {version:53,name:'phase1_hardening_and_payroll_dataflow',statements:[
    "ALTER TABLE users ADD COLUMN status VARCHAR(20) NOT NULL DEFAULT 'Active'",
    "ALTER TABLE payroll_period_drafts ADD COLUMN status VARCHAR(20) NOT NULL DEFAULT 'Open'",
    'ALTER TABLE payslips ADD COLUMN tax_breakdown_json TEXT',
    'ALTER TABLE payslips ADD COLUMN ot_breakdown_json TEXT',
    'ALTER TABLE lwf_state_configs ADD COLUMN applicable_months VARCHAR(40)',
    'ALTER TABLE lwf_state_configs ADD COLUMN enabled INTEGER NOT NULL DEFAULT 1',
    'ALTER TABLE payroll_confirmed_absences ADD COLUMN day_fraction DECIMAL(4,2) NOT NULL DEFAULT 1',
    "ALTER TABLE payroll_confirmed_absences ADD COLUMN source_type VARCHAR(32) NOT NULL DEFAULT 'manual'",
    "CREATE TABLE IF NOT EXISTS pt_state_slabs (id VARCHAR(64) PRIMARY KEY,company_id VARCHAR(64) NOT NULL,state_code VARCHAR(16) NOT NULL,min_gross DECIMAL(12,2) NOT NULL DEFAULT 0,max_gross DECIMAL(12,2),tax_amount DECIMAL(10,2) NOT NULL DEFAULT 0,specific_month INTEGER,gender_filter VARCHAR(16) NOT NULL DEFAULT 'ALL',active INTEGER NOT NULL DEFAULT 1,updated_by VARCHAR(64),updated_at VARCHAR(40) NOT NULL,FOREIGN KEY(company_id) REFERENCES companies(id))",
    'CREATE INDEX IF NOT EXISTS pt_state_slabs_lookup ON pt_state_slabs(company_id,state_code,active)',
    "CREATE TABLE IF NOT EXISTS scheduler_runs (id VARCHAR(64) PRIMARY KEY,company_id VARCHAR(64) NOT NULL,job_name VARCHAR(64) NOT NULL,run_key VARCHAR(80) NOT NULL,status VARCHAR(20) NOT NULL,summary TEXT,executed_at VARCHAR(40) NOT NULL,UNIQUE(company_id,job_name,run_key),FOREIGN KEY(company_id) REFERENCES companies(id))"
  ],run:async q=>{
    const recons = await q('SELECT draft_id, company_id, state FROM payroll_reconciliation');
    for (const r of recons) {
      await q('UPDATE payroll_period_drafts SET status=? WHERE id=? AND company_id=?', [r.state || 'Open', r.draft_id, r.company_id]);
    }
  }},
  {version:54,name:'onboarding_access_modes_and_document_slots',statements:[
    "ALTER TABLE employees ADD COLUMN access_mode VARCHAR(32) NOT NULL DEFAULT 'ess_now'",
    'ALTER TABLE employees ADD COLUMN whatsapp_number VARCHAR(40)',
    'ALTER TABLE employees ADD COLUMN default_shift_master_id VARCHAR(64)',
    'ALTER TABLE employees ADD COLUMN biometric_code VARCHAR(64)',
    'ALTER TABLE employee_documents ADD COLUMN slot_key VARCHAR(40)',
    'CREATE INDEX IF NOT EXISTS employees_company_status_idx ON employees(company_id,status)'
  ]},
  {version:55,name:'structured_offboarding_forms_exit_interviews_and_letters',statements:[
    'ALTER TABLE offboarding_tasks ADD COLUMN form_data_json TEXT',
    'ALTER TABLE offboarding_tasks ADD COLUMN waiver_reason VARCHAR(400)',
    "CREATE TABLE IF NOT EXISTS offboarding_exit_interviews (id VARCHAR(64) PRIMARY KEY,company_id VARCHAR(64) NOT NULL,case_id VARCHAR(64) NOT NULL UNIQUE,employee_id VARCHAR(64) NOT NULL,primary_exit_reason VARCHAR(80) NOT NULL,rating_role INTEGER NOT NULL,rating_manager INTEGER NOT NULL,rating_compensation INTEGER NOT NULL,rating_culture INTEGER NOT NULL,open_feedback TEXT,attrition_type VARCHAR(24),eligible_for_rehire VARCHAR(20),hr_notes TEXT,submitted_by_source VARCHAR(16) NOT NULL DEFAULT 'HR',submitted_by VARCHAR(64),submitted_at VARCHAR(40) NOT NULL,updated_by VARCHAR(64),updated_at VARCHAR(40) NOT NULL,FOREIGN KEY(company_id) REFERENCES companies(id),FOREIGN KEY(case_id) REFERENCES offboarding_cases(id),FOREIGN KEY(employee_id) REFERENCES employees(id))",
    'CREATE INDEX IF NOT EXISTS exit_interviews_case_idx ON offboarding_exit_interviews(company_id,case_id)',
    "CREATE TABLE IF NOT EXISTS offboarding_separation_letters (id VARCHAR(64) PRIMARY KEY,company_id VARCHAR(64) NOT NULL,case_id VARCHAR(64) NOT NULL UNIQUE,employee_id VARCHAR(64) NOT NULL,letter_format VARCHAR(32) NOT NULL DEFAULT 'combined',reference_no VARCHAR(80) NOT NULL,issued_on VARCHAR(10) NOT NULL,fields_json TEXT NOT NULL,body_text TEXT NOT NULL,published_doc_id VARCHAR(64),published_at VARCHAR(40),updated_by VARCHAR(64),updated_at VARCHAR(40) NOT NULL,FOREIGN KEY(company_id) REFERENCES companies(id),FOREIGN KEY(case_id) REFERENCES offboarding_cases(id),FOREIGN KEY(employee_id) REFERENCES employees(id))",
    'CREATE INDEX IF NOT EXISTS separation_letters_case_idx ON offboarding_separation_letters(company_id,case_id)'
  ]},
  {version:56,name:'regularization_policies_and_auto_approval',statements:[
    'ALTER TABLE regularization_requests ADD COLUMN auto_approved INTEGER NOT NULL DEFAULT 0',
    'ALTER TABLE regularization_requests ADD COLUMN policy_id VARCHAR(64)',
    'ALTER TABLE regularization_requests ADD COLUMN rule_matched VARCHAR(40)',
    "CREATE TABLE IF NOT EXISTS regularization_policies (id VARCHAR(64) PRIMARY KEY,company_id VARCHAR(64) NOT NULL,name VARCHAR(120) NOT NULL DEFAULT 'Enterprise Regularization Policy',effective_from VARCHAR(10) NOT NULL,status VARCHAR(16) NOT NULL DEFAULT 'Active',max_lookback_days INTEGER NOT NULL DEFAULT 30,monthly_auto_approve_limit INTEGER NOT NULL DEFAULT 3,missed_punch_enabled INTEGER NOT NULL DEFAULT 1,missed_punch_window_days INTEGER NOT NULL DEFAULT 7,missed_punch_auto_approve_max_minutes INTEGER NOT NULL DEFAULT 60,missed_punch_auto_approve_monthly_cap INTEGER NOT NULL DEFAULT 2,shift_mismatch_enabled INTEGER NOT NULL DEFAULT 1,shift_mismatch_tolerance_minutes INTEGER NOT NULL DEFAULT 120,shift_mismatch_auto_approve_max_minutes INTEGER NOT NULL DEFAULT 45,shift_mismatch_allow_cross_shift INTEGER NOT NULL DEFAULT 1,strike_forgiveness_enabled INTEGER NOT NULL DEFAULT 1,strike_window_days INTEGER NOT NULL DEFAULT 14,strike_max_daily_hours DECIMAL(4,2) NOT NULL DEFAULT 9.0,strike_auto_approve_max_hours DECIMAL(4,2) NOT NULL DEFAULT 4.0,strike_require_location_note INTEGER NOT NULL DEFAULT 0,notes VARCHAR(500),created_by VARCHAR(64) NOT NULL,created_at VARCHAR(40) NOT NULL,UNIQUE(company_id,effective_from),FOREIGN KEY(company_id) REFERENCES companies(id))",
    'CREATE INDEX IF NOT EXISTS reg_policies_company_eff_idx ON regularization_policies(company_id,status,effective_from)'
  ]},
  {version:57,name:'employees_optimistic_locking_row_version',statements:[
    'ALTER TABLE employees ADD COLUMN row_version INTEGER NOT NULL DEFAULT 1'
  ]},
  {version:58,name:'tenant_module_flags_and_governance_audit',statements:[
    "CREATE TABLE IF NOT EXISTS tenant_module_flags (id VARCHAR(64) PRIMARY KEY,tenant_id VARCHAR(64) NOT NULL,company_id VARCHAR(64),module_key VARCHAR(64) NOT NULL,is_entitled INTEGER NOT NULL DEFAULT 1,is_enabled INTEGER NOT NULL DEFAULT 1,mode_code VARCHAR(32),effective_from VARCHAR(10),disabled_reason TEXT,row_version INTEGER NOT NULL DEFAULT 1,updated_by VARCHAR(64),updated_at VARCHAR(40) NOT NULL,FOREIGN KEY(tenant_id) REFERENCES companies(id))",
    'CREATE INDEX IF NOT EXISTS idx_tmf_lookup ON tenant_module_flags(tenant_id,company_id,is_enabled)',
    "CREATE TABLE IF NOT EXISTS module_flag_audit (id VARCHAR(64) PRIMARY KEY,tenant_id VARCHAR(64) NOT NULL,company_id VARCHAR(64),actor_person_id VARCHAR(64) NOT NULL,actor_name VARCHAR(150) NOT NULL,actor_role VARCHAR(120) NOT NULL,ip_address VARCHAR(80),before_json TEXT NOT NULL,after_json TEXT NOT NULL,reason TEXT NOT NULL,idempotency_key VARCHAR(128),created_at VARCHAR(40) NOT NULL)",
    'CREATE INDEX IF NOT EXISTS idx_module_flag_audit_tenant ON module_flag_audit(tenant_id,created_at)',
    "CREATE TABLE IF NOT EXISTS api_idempotency_keys (id VARCHAR(64) PRIMARY KEY,company_id VARCHAR(64) NOT NULL,endpoint VARCHAR(120) NOT NULL,idem_key VARCHAR(128) NOT NULL,response_status INTEGER NOT NULL,response_json TEXT NOT NULL,created_at VARCHAR(40) NOT NULL)",
    'CREATE UNIQUE INDEX IF NOT EXISTS uq_api_idempotency_keys ON api_idempotency_keys(company_id,endpoint,idem_key)'
  ],run:async(q,provider)=>{
    if(provider==='sqlite'||provider==='postgres'){
      await q('CREATE UNIQUE INDEX IF NOT EXISTS uq_tenant_module_flags_default ON tenant_module_flags(tenant_id,module_key) WHERE company_id IS NULL');
      await q('CREATE UNIQUE INDEX IF NOT EXISTS uq_tenant_module_flags_company ON tenant_module_flags(tenant_id,company_id,module_key) WHERE company_id IS NOT NULL');
    }else if(provider==='mssql'){
      await q("IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'uq_tenant_module_flags_default' AND object_id = OBJECT_ID(N'dbo.tenant_module_flags')) CREATE UNIQUE INDEX uq_tenant_module_flags_default ON dbo.tenant_module_flags(tenant_id,module_key) WHERE company_id IS NULL");
      await q("IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'uq_tenant_module_flags_company' AND object_id = OBJECT_ID(N'dbo.tenant_module_flags')) CREATE UNIQUE INDEX uq_tenant_module_flags_company ON dbo.tenant_module_flags(tenant_id,company_id,module_key) WHERE company_id IS NOT NULL");
    }else{
      await q('CREATE INDEX IF NOT EXISTS idx_tmf_tenant_mod ON tenant_module_flags(tenant_id,module_key)');
    }
    const { MODULE_CATALOG } = await import('../shared/modules/catalogData.js');
    const companies=await q('SELECT id FROM companies');
    const now=new Date().toISOString();
    for(const comp of companies){
      const settingsRows=await q('SELECT data FROM company_settings WHERE company_id=?',[comp.id]);
      let legacyFeatures=null;
      try{legacyFeatures=settingsRows.length?JSON.parse(settingsRows[0].data)?.features:null}catch{}
      const assetRows=await q('SELECT COUNT(*) AS n FROM company_assets WHERE company_id=?',[comp.id]).catch(()=>[{n:0}]);
      const hasLiveAssets=Number(assetRows[0]?.n||0)>0;
      for(const mod of MODULE_CATALOG){
        const exists=await q('SELECT id FROM tenant_module_flags WHERE tenant_id=? AND company_id IS NULL AND module_key=?',[comp.id,mod.key]);
        if(exists.length)continue;
        let entitled=mod.defaultEntitled?1:0;
        let enabled=mod.defaultEnabled?1:0;
        let mode=mod.defaultMode||null;
        if(legacyFeatures){
          const legacyMap=legacyFeatures.modules||{};
          if(mod.key==='MOD_LEAVE'&&legacyFeatures.leave===false)enabled=0;
          else if(mod.key==='MOD_PAYROLL'){
            const pm=legacyFeatures.payrollMode;
            mode=pm==='full'?'FULL_STATUTORY':pm==='basic'?'BASIC_NON_STAT':'NONE';
            enabled=legacyMap.payroll===false?0:(mode==='NONE'?0:1);
          }else if(mod.key==='INT_PAYROLL_CONNECTOR'){
            enabled=legacyMap.payroll_connector!==undefined?(legacyMap.payroll_connector?1:0):1;
          }else if(mod.key==='MOD_ASSETS'){
            entitled=(hasLiveAssets||legacyMap.assets===true)?1:0;
            enabled=(hasLiveAssets&&legacyMap.assets!==false)?1:0;
          }else if(mod.legacyKey&&legacyMap[mod.legacyKey]!==undefined&&!mod.isCoreLocked){
            enabled=legacyMap[mod.legacyKey]?1:0;
          }
        }else if(mod.key==='MOD_ASSETS'&&hasLiveAssets){
          entitled=1;enabled=1;
        }
        await q('INSERT INTO tenant_module_flags(id,tenant_id,company_id,module_key,is_entitled,is_enabled,mode_code,row_version,updated_at) VALUES(?,?,?,?,?,?,?,?,?)',[`${comp.id}:${mod.key}`,comp.id,null,mod.key,entitled,enabled,mode,1,now]);
      }
    }
  }},
  {version:59,name:'batch2_attendance_parity',statements:[
    "ALTER TABLE attendance_policies ADD COLUMN punch_mode VARCHAR(24) NOT NULL DEFAULT 'FIRST_LAST'",
    'ALTER TABLE attendance_policies ADD COLUMN auto_break_minutes INTEGER NOT NULL DEFAULT 0',
    'ALTER TABLE attendance_policies ADD COLUMN break_threshold_minutes INTEGER NOT NULL DEFAULT 360',
    'ALTER TABLE attendance_policies ADD COLUMN geofence_max_accuracy_m INTEGER NOT NULL DEFAULT 100',
    'ALTER TABLE attendance_policies ADD COLUMN row_version INTEGER NOT NULL DEFAULT 1',
    "ALTER TABLE shift_masters ADD COLUMN punch_mode VARCHAR(24) NOT NULL DEFAULT 'FIRST_LAST'",
    'ALTER TABLE shift_masters ADD COLUMN auto_break_minutes INTEGER NOT NULL DEFAULT 0',
    'ALTER TABLE shift_masters ADD COLUMN break_threshold_minutes INTEGER NOT NULL DEFAULT 360',
    'ALTER TABLE shift_masters ADD COLUMN geofence_max_accuracy_m INTEGER NOT NULL DEFAULT 100',
    'ALTER TABLE shift_masters ADD COLUMN row_version INTEGER NOT NULL DEFAULT 1',
    'ALTER TABLE employees ADD COLUMN primary_device_id VARCHAR(128)',
    'ALTER TABLE employees ADD COLUMN device_bound_at VARCHAR(40)',
    'ALTER TABLE employees ADD COLUMN device_reset_count INTEGER NOT NULL DEFAULT 0',
    'ALTER TABLE employees ADD COLUMN device_last_reset_by VARCHAR(64)',
    'ALTER TABLE employees ADD COLUMN device_last_reset_at VARCHAR(40)',
    'ALTER TABLE punches ADD COLUMN attendance_date VARCHAR(10)',
    "ALTER TABLE punches ADD COLUMN capture_method VARCHAR(32) NOT NULL DEFAULT 'WEB'",
    'ALTER TABLE punches ADD COLUMN device_id VARCHAR(128)',
    'ALTER TABLE punches ADD COLUMN is_mock_location INTEGER NOT NULL DEFAULT 0',
    'ALTER TABLE punches ADD COLUMN gps_accuracy_m INTEGER',
    'ALTER TABLE punches ADD COLUMN outside_geofence_m INTEGER',
    'ALTER TABLE punches ADD COLUMN selfie_object_key VARCHAR(255)',
    "ALTER TABLE punches ADD COLUMN review_status VARCHAR(24) NOT NULL DEFAULT 'NONE'",
    'ALTER TABLE punches ADD COLUMN review_flags_json TEXT',
    'ALTER TABLE punches ADD COLUMN reviewed_by VARCHAR(64)',
    'ALTER TABLE punches ADD COLUMN reviewed_at VARCHAR(40)',
    'ALTER TABLE punches ADD COLUMN review_note VARCHAR(500)',
    'ALTER TABLE punches ADD COLUMN row_version INTEGER NOT NULL DEFAULT 1',
    "CREATE TABLE IF NOT EXISTS bulk_shift_change_batches (id VARCHAR(64) PRIMARY KEY,company_id VARCHAR(64) NOT NULL,tenant_id VARCHAR(64) NOT NULL,effective_from VARCHAR(10) NOT NULL,target_shift_id VARCHAR(64) NOT NULL,target_weekly_off_json TEXT,affected_count INTEGER NOT NULL DEFAULT 0,reason VARCHAR(500) NOT NULL,idempotency_key VARCHAR(128),created_by VARCHAR(64) NOT NULL,created_at VARCHAR(40) NOT NULL,FOREIGN KEY(company_id) REFERENCES companies(id))",
    "CREATE TABLE IF NOT EXISTS employee_shift_assignments (id VARCHAR(64) PRIMARY KEY,company_id VARCHAR(64) NOT NULL,employee_id VARCHAR(64) NOT NULL,effective_from VARCHAR(10) NOT NULL,effective_to VARCHAR(10),shift_master_id VARCHAR(64) NOT NULL,weekly_off_json TEXT,batch_id VARCHAR(64),reason VARCHAR(500) NOT NULL,created_by VARCHAR(64) NOT NULL,created_at VARCHAR(40) NOT NULL,FOREIGN KEY(company_id) REFERENCES companies(id),FOREIGN KEY(employee_id) REFERENCES employees(id))",
    "CREATE TABLE IF NOT EXISTS qr_kiosk_nonces (id VARCHAR(64) PRIMARY KEY,company_id VARCHAR(64) NOT NULL,site_id VARCHAR(64) NOT NULL,employee_id VARCHAR(64) NOT NULL,nonce VARCHAR(128) NOT NULL,window_bucket INTEGER NOT NULL,used_at VARCHAR(40) NOT NULL,UNIQUE(company_id,employee_id,nonce),FOREIGN KEY(company_id) REFERENCES companies(id),FOREIGN KEY(employee_id) REFERENCES employees(id))",
    'CREATE INDEX IF NOT EXISTS idx_punches_company_att_date_review ON punches(company_id,attendance_date,review_status)',
    'CREATE INDEX IF NOT EXISTS idx_punches_company_emp_occurred ON punches(company_id,employee_id,occurred_at)',
    'CREATE INDEX IF NOT EXISTS idx_esa_company_emp_eff ON employee_shift_assignments(company_id,employee_id,effective_from,effective_to)',
    'CREATE INDEX IF NOT EXISTS idx_bscb_company_created ON bulk_shift_change_batches(company_id,created_at)',
    'CREATE INDEX IF NOT EXISTS idx_qkn_site_bucket ON qr_kiosk_nonces(company_id,site_id,window_bucket)'
  ],run:async q=>{
    await q("UPDATE punches SET attendance_date = SUBSTR(occurred_at, 1, 10) WHERE attendance_date IS NULL");
  }},
  {version:60,name:'batch3_backfill_custom_fields_mapper',statements:[
    'ALTER TABLE employees ADD COLUMN cf_01 TEXT',
    'ALTER TABLE employees ADD COLUMN cf_02 TEXT',
    'ALTER TABLE employees ADD COLUMN cf_03 TEXT',
    'ALTER TABLE employees ADD COLUMN cf_04 TEXT',
    'ALTER TABLE employees ADD COLUMN cf_05 TEXT',
    'ALTER TABLE employees ADD COLUMN cf_06 TEXT',
    'ALTER TABLE employees ADD COLUMN cf_07 TEXT',
    'ALTER TABLE employees ADD COLUMN cf_08 TEXT',
    'ALTER TABLE employees ADD COLUMN cf_09 TEXT',
    'ALTER TABLE employees ADD COLUMN cf_10 TEXT',
    'ALTER TABLE employees ADD COLUMN payroll_code VARCHAR(64)',
    'ALTER TABLE employees ADD COLUMN worker_type VARCHAR(48)',
    'ALTER TABLE employees ADD COLUMN base_site_code VARCHAR(64)',
    'ALTER TABLE employees ADD COLUMN work_site_code VARCHAR(64)',
    'ALTER TABLE employees ADD COLUMN cost_center_code VARCHAR(64)',
    "ALTER TABLE employees ADD COLUMN external_source VARCHAR(32) NOT NULL DEFAULT 'LOCAL'",
    'ALTER TABLE employees ADD COLUMN external_id_type VARCHAR(32)',
    'ALTER TABLE employees ADD COLUMN external_person_id VARCHAR(128)',
    'ALTER TABLE employees ADD COLUMN external_synced_at VARCHAR(40)',
    'ALTER TABLE employees ADD COLUMN sync_watermarks_json TEXT',
    'ALTER TABLE employees ADD COLUMN import_batch_id VARCHAR(64)',
    "ALTER TABLE employees ADD COLUMN data_origin VARCHAR(24) NOT NULL DEFAULT 'LIVE'",
    "CREATE TABLE IF NOT EXISTS custom_field_definitions (id VARCHAR(64) PRIMARY KEY,company_id VARCHAR(64) NOT NULL,tenant_id VARCHAR(64) NOT NULL,slot_key VARCHAR(10) NOT NULL,label VARCHAR(120) NOT NULL,data_type VARCHAR(16) NOT NULL DEFAULT 'TEXT',select_options_json TEXT,is_enabled INTEGER NOT NULL DEFAULT 0,is_required INTEGER NOT NULL DEFAULT 0,show_in_heatmap_filter INTEGER NOT NULL DEFAULT 0,show_in_manager_workspace INTEGER NOT NULL DEFAULT 0,is_sensitive_masked INTEGER NOT NULL DEFAULT 0,include_in_export INTEGER NOT NULL DEFAULT 0,row_version INTEGER NOT NULL DEFAULT 1,updated_by VARCHAR(64),updated_at VARCHAR(40) NOT NULL,UNIQUE(company_id,slot_key),FOREIGN KEY(company_id) REFERENCES companies(id))",
    "CREATE TABLE IF NOT EXISTS person_relationships (id VARCHAR(64) PRIMARY KEY,company_id VARCHAR(64) NOT NULL,employee_id VARCHAR(64) NOT NULL,manager_employee_id VARCHAR(64) NOT NULL,relationship_type VARCHAR(32) NOT NULL,source VARCHAR(32) NOT NULL DEFAULT 'CSV_IMPORT',import_batch_id VARCHAR(64),effective_from VARCHAR(10) NOT NULL,effective_to VARCHAR(10),created_at VARCHAR(40) NOT NULL,updated_at VARCHAR(40) NOT NULL,UNIQUE(company_id,employee_id,manager_employee_id,relationship_type),FOREIGN KEY(company_id) REFERENCES companies(id),FOREIGN KEY(employee_id) REFERENCES employees(id),FOREIGN KEY(manager_employee_id) REFERENCES employees(id))",
    "CREATE TABLE IF NOT EXISTS import_mapping_profiles (id VARCHAR(64) PRIMARY KEY,company_id VARCHAR(64) NOT NULL,name VARCHAR(120) NOT NULL,dataset_type VARCHAR(40) NOT NULL,source_system VARCHAR(32) NOT NULL DEFAULT 'CSV',date_format VARCHAR(16) NOT NULL DEFAULT 'YYYY-MM-DD',mapping_json TEXT NOT NULL,is_system_template INTEGER NOT NULL DEFAULT 0,row_version INTEGER NOT NULL DEFAULT 1,created_by VARCHAR(64) NOT NULL,created_at VARCHAR(40) NOT NULL,updated_by VARCHAR(64),updated_at VARCHAR(40) NOT NULL,UNIQUE(company_id,name,dataset_type),FOREIGN KEY(company_id) REFERENCES companies(id))",
    "CREATE TABLE IF NOT EXISTS integration_sync_runs (id VARCHAR(64) PRIMARY KEY,company_id VARCHAR(64) NOT NULL,tenant_id VARCHAR(64) NOT NULL,dataset_type VARCHAR(40) NOT NULL,import_mode VARCHAR(32) NOT NULL,source_system VARCHAR(32) NOT NULL DEFAULT 'CSV',source_filename VARCHAR(200),source_checksum_sha256 VARCHAR(64) NOT NULL,cutover_date VARCHAR(10),date_format VARCHAR(16) NOT NULL DEFAULT 'YYYY-MM-DD',attendance_mode VARCHAR(24),purge_mode INTEGER NOT NULL DEFAULT 0,status VARCHAR(24) NOT NULL DEFAULT 'COMMITTED',total_rows INTEGER NOT NULL DEFAULT 0,created_count INTEGER NOT NULL DEFAULT 0,updated_count INTEGER NOT NULL DEFAULT 0,skipped_count INTEGER NOT NULL DEFAULT 0,dlq_count INTEGER NOT NULL DEFAULT 0,audit_note VARCHAR(500) NOT NULL,rollback_note VARCHAR(500),rolled_back_by VARCHAR(64),rolled_back_at VARCHAR(40),idempotency_key VARCHAR(128),payload_hash VARCHAR(64),created_by VARCHAR(64) NOT NULL,created_at VARCHAR(40) NOT NULL,FOREIGN KEY(company_id) REFERENCES companies(id))",
    "CREATE TABLE IF NOT EXISTS integration_dlq (id VARCHAR(64) PRIMARY KEY,company_id VARCHAR(64) NOT NULL,sync_run_id VARCHAR(64) NOT NULL,row_number INTEGER NOT NULL,error_code VARCHAR(64) NOT NULL,error_message VARCHAR(500) NOT NULL,identifier VARCHAR(190),raw_row_json TEXT NOT NULL,resolved INTEGER NOT NULL DEFAULT 0,created_at VARCHAR(40) NOT NULL,FOREIGN KEY(company_id) REFERENCES companies(id),FOREIGN KEY(sync_run_id) REFERENCES integration_sync_runs(id))",
    'ALTER TABLE punches ADD COLUMN import_batch_id VARCHAR(64)',
    "ALTER TABLE punches ADD COLUMN data_origin VARCHAR(24) NOT NULL DEFAULT 'LIVE'",
    'ALTER TABLE leave_ledger ADD COLUMN import_batch_id VARCHAR(64)',
    "ALTER TABLE leave_ledger ADD COLUMN data_origin VARCHAR(24) NOT NULL DEFAULT 'LIVE'",
    "CREATE TABLE IF NOT EXISTS attendance_daily (id VARCHAR(64) PRIMARY KEY,company_id VARCHAR(64) NOT NULL,employee_id VARCHAR(64) NOT NULL,attendance_date VARCHAR(10) NOT NULL,status_code VARCHAR(24) NOT NULL,in_time VARCHAR(40),out_time VARCHAR(40),worked_minutes INTEGER NOT NULL DEFAULT 0,overtime_minutes INTEGER NOT NULL DEFAULT 0,late_minutes INTEGER NOT NULL DEFAULT 0,shift_code VARCHAR(32),is_sealed INTEGER NOT NULL DEFAULT 0,sealed_mode VARCHAR(24) NOT NULL DEFAULT 'RECALCULATE_OPEN',data_origin VARCHAR(24) NOT NULL DEFAULT 'LIVE',import_batch_id VARCHAR(64),created_at VARCHAR(40) NOT NULL,updated_at VARCHAR(40) NOT NULL,UNIQUE(company_id,employee_id,attendance_date),FOREIGN KEY(company_id) REFERENCES companies(id),FOREIGN KEY(employee_id) REFERENCES employees(id))",
    "CREATE TABLE IF NOT EXISTS ot_od_records (id VARCHAR(64) PRIMARY KEY,company_id VARCHAR(64) NOT NULL,employee_id VARCHAR(64) NOT NULL,record_date VARCHAR(10) NOT NULL,record_type VARCHAR(16) NOT NULL,minutes INTEGER NOT NULL DEFAULT 0,status VARCHAR(24) NOT NULL DEFAULT 'Approved',remarks VARCHAR(500),data_origin VARCHAR(24) NOT NULL DEFAULT 'LIVE',import_batch_id VARCHAR(64),created_by VARCHAR(64) NOT NULL,created_at VARCHAR(40) NOT NULL,UNIQUE(company_id,employee_id,record_date,record_type),FOREIGN KEY(company_id) REFERENCES companies(id),FOREIGN KEY(employee_id) REFERENCES employees(id))",
    "CREATE TABLE IF NOT EXISTS historical_payroll_summaries (id VARCHAR(64) PRIMARY KEY,company_id VARCHAR(64) NOT NULL,employee_id VARCHAR(64) NOT NULL,period VARCHAR(7) NOT NULL,payable_days DECIMAL(6,2) NOT NULL DEFAULT 0,lop_days DECIMAL(6,2) NOT NULL DEFAULT 0,ot_minutes INTEGER NOT NULL DEFAULT 0,gross_amount DECIMAL(14,2) NOT NULL DEFAULT 0,net_amount DECIMAL(14,2) NOT NULL DEFAULT 0,currency VARCHAR(12) NOT NULL DEFAULT 'INR',data_origin VARCHAR(24) NOT NULL DEFAULT 'HISTORICAL_IMPORT',import_batch_id VARCHAR(64),created_by VARCHAR(64) NOT NULL,created_at VARCHAR(40) NOT NULL,UNIQUE(company_id,employee_id,period),FOREIGN KEY(company_id) REFERENCES companies(id),FOREIGN KEY(employee_id) REFERENCES employees(id))",
    'CREATE INDEX IF NOT EXISTS idx_emp_ext_person ON employees(company_id,external_source,external_person_id)',
    'CREATE INDEX IF NOT EXISTS idx_emp_import_batch ON employees(company_id,import_batch_id)',
    'CREATE INDEX IF NOT EXISTS idx_pr_company_emp ON person_relationships(company_id,employee_id,relationship_type)',
    'CREATE INDEX IF NOT EXISTS idx_isr_company_created ON integration_sync_runs(company_id,created_at)',
    'CREATE INDEX IF NOT EXISTS idx_isr_company_checksum ON integration_sync_runs(company_id,source_checksum_sha256,status)',
    'CREATE INDEX IF NOT EXISTS idx_dlq_run ON integration_dlq(company_id,sync_run_id,row_number)',
    'CREATE INDEX IF NOT EXISTS idx_ad_company_date ON attendance_daily(company_id,attendance_date)',
    'CREATE INDEX IF NOT EXISTS idx_ad_batch ON attendance_daily(company_id,import_batch_id)'
  ]},
  {version:61,name:'batch4_sftp_code_mappings_exports',statements:[
    "CREATE TABLE IF NOT EXISTS external_code_mappings (id VARCHAR(64) PRIMARY KEY,tenant_id VARCHAR(64) NOT NULL,company_id VARCHAR(64),external_source VARCHAR(32) NOT NULL,category VARCHAR(32) NOT NULL,external_code VARCHAR(128) NOT NULL,internal_code VARCHAR(128) NOT NULL,is_active INTEGER NOT NULL DEFAULT 1,row_version INTEGER NOT NULL DEFAULT 1,updated_by VARCHAR(64),updated_at VARCHAR(40) NOT NULL)",
    "CREATE TABLE IF NOT EXISTS integration_connections (id VARCHAR(64) PRIMARY KEY,tenant_id VARCHAR(64) NOT NULL,company_id VARCHAR(64),name VARCHAR(120) NOT NULL,external_source VARCHAR(32) NOT NULL,direction VARCHAR(24) NOT NULL DEFAULT 'INBOUND',transport VARCHAR(24) NOT NULL DEFAULT 'SFTP',host VARCHAR(255),port INTEGER NOT NULL DEFAULT 22,username VARCHAR(128),auth_method VARCHAR(24) NOT NULL DEFAULT 'SSH_KEY',secret_ciphertext TEXT,known_host_fingerprint VARCHAR(160),inbound_path VARCHAR(255),outbound_path VARCHAR(255),archive_path VARCHAR(255),require_ready_marker INTEGER NOT NULL DEFAULT 1,pgp_enabled INTEGER NOT NULL DEFAULT 0,pgp_public_key_armored TEXT,pgp_private_key_ref VARCHAR(160),mapping_profile_id VARCHAR(64),schedule_cron VARCHAR(64),expected_interval_minutes INTEGER NOT NULL DEFAULT 1440,is_enabled INTEGER NOT NULL DEFAULT 1,last_checked_at VARCHAR(40),last_success_at VARCHAR(40),last_missing_alert_at VARCHAR(40),row_version INTEGER NOT NULL DEFAULT 1,created_at VARCHAR(40) NOT NULL,updated_by VARCHAR(64),updated_at VARCHAR(40) NOT NULL)",
    'ALTER TABLE integration_sync_runs ADD COLUMN connection_id VARCHAR(64)',
    "ALTER TABLE integration_sync_runs ADD COLUMN transport VARCHAR(24) NOT NULL DEFAULT 'MANUAL_UPLOAD'",
    'ALTER TABLE integration_sync_runs ADD COLUMN remote_filename VARCHAR(255)',
    'ALTER TABLE integration_sync_runs ADD COLUMN pgp_encrypted INTEGER NOT NULL DEFAULT 0',
    'ALTER TABLE integration_sync_runs ADD COLUMN file_size_bytes INTEGER',
    'ALTER TABLE integration_sync_runs ADD COLUMN error_summary VARCHAR(500)',
    'ALTER TABLE integration_sync_runs ADD COLUMN retry_of_run_id VARCHAR(64)',
    'ALTER TABLE integration_sync_runs ADD COLUMN started_at VARCHAR(40)',
    'ALTER TABLE integration_sync_runs ADD COLUMN finished_at VARCHAR(40)',
    'ALTER TABLE integration_sync_runs ADD COLUMN missing_file_alert_sent_at VARCHAR(40)',
    "ALTER TABLE integration_dlq ADD COLUMN resolution_status VARCHAR(24) NOT NULL DEFAULT 'OPEN'",
    'ALTER TABLE integration_dlq ADD COLUMN resolution_reason VARCHAR(500)',
    'ALTER TABLE integration_dlq ADD COLUMN resolved_by VARCHAR(64)',
    'ALTER TABLE integration_dlq ADD COLUMN resolved_at VARCHAR(40)',
    'ALTER TABLE integration_dlq ADD COLUMN retry_count INTEGER NOT NULL DEFAULT 0',
    "CREATE TABLE IF NOT EXISTS sealed_export_runs (id VARCHAR(64) PRIMARY KEY,tenant_id VARCHAR(64) NOT NULL,company_id VARCHAR(64) NOT NULL,connection_id VARCHAR(64),period_key VARCHAR(16) NOT NULL,template_type VARCHAR(40) NOT NULL,snapshot_version INTEGER NOT NULL,previous_snapshot_version INTEGER,is_retro_delta INTEGER NOT NULL DEFAULT 0,row_count INTEGER NOT NULL DEFAULT 0,unmapped_warning_count INTEGER NOT NULL DEFAULT 0,checksum_sha256 VARCHAR(64) NOT NULL,delivered_transport VARCHAR(24) NOT NULL DEFAULT 'MANUAL_DOWNLOAD',delivery_status VARCHAR(24) NOT NULL DEFAULT 'READY',exported_by VARCHAR(64) NOT NULL,exported_at VARCHAR(40) NOT NULL,FOREIGN KEY(company_id) REFERENCES companies(id))",
    'CREATE INDEX IF NOT EXISTS idx_ecm_lookup ON external_code_mappings(tenant_id,external_source,category,is_active)',
    'CREATE INDEX IF NOT EXISTS idx_ic_tenant_enabled ON integration_connections(tenant_id,company_id,is_enabled)',
    'CREATE INDEX IF NOT EXISTS idx_isr_conn_status ON integration_sync_runs(company_id,connection_id,status)',
    'CREATE INDEX IF NOT EXISTS idx_ser_company_period ON sealed_export_runs(company_id,period_key,template_type,exported_at)'
  ],run:async (q,provider)=>{
    if(provider==='sqlite'){
      await q('CREATE UNIQUE INDEX IF NOT EXISTS uq_ecm_tenant_company_code ON external_code_mappings(tenant_id,company_id,external_source,category,external_code) WHERE company_id IS NOT NULL');
      await q('CREATE UNIQUE INDEX IF NOT EXISTS uq_ecm_tenant_default_code ON external_code_mappings(tenant_id,external_source,category,external_code) WHERE company_id IS NULL');
    }
  }},
  batch5Migration,
  siteWeeklyOffMigration,
  outcomeConfirmationMigration,
  outcomeVoidMigration,
  rosterCancellationMigration,
  rosterIdentityMigration,
  crossEngineGuardsMigration,
  crossEngineSourceMigration,
  trustedCompanyPrincipalsMigration,
  companyPreferencesMigration,
  trustedTenantMigration,
  resolveTenantMigration,
  deviceSignoffGuardsMigration,
  sftpTenantMembersMigration,
  moduleFlagsV2Migration,
  flagCheckpointMigration,
  setupStateCheckMigration,
  flagStagingGrantsMigration,
  mssqlNullableUniqueMigration,
  externalCodeMappingsIndexesMigration,
  auditOperatorProcsMigration,
  bootstrapCountersMigration,
  bootstrapTriggerHealthMigration,
  flagOperatorProcsMigration,
  perfIndexesMigration,
  sessionRevocationProcsMigration,
  preauthReconcileMigration,
  tier1AuthDiscoveryMigration,
  rbacTier5RevokeMigration,
  signedRlsSafeZdelMigration,
  sessionRevokeVariantsMigration,
  tier4CfgDeleteMigration,
  punchesCoveringIndexMigration,
  scopedSessionRevocationMigration,
  companyAttestationMigration,
  companyInventoryEpochMigration,
  companyInventoryChainV2Migration,
  companyInventoryV1TransitionMigration,
  flagMaintLockProcMigration,
  flagMaintRwProcsMigration,
  flagMaintBoundaryMigration,
  flagMaintRollbackV3Migration,
  flagMaintRollbackV4Migration,
  flagRollbackSafetyPauseMigration,
  flagMaintRollbackV5Migration,
  flagMaintRollbackV6Migration,
  flagMaintCutoverV7Migration,
  flagOperatorV8Migration,
  flagCutoverV9Migration,
  leaveRequestSealedGuardsMigration,
  scopedPasswordResetMigration,
  scopedOffboardingCleanupMigration,
  singleOrgModuleFlagsMigration,
  scopedLegacyCleanupMigration,
  {version:117,name:'integration_archive_state',statements:[
    'ALTER TABLE external_code_mappings ADD COLUMN archived_at VARCHAR(40)',
    'ALTER TABLE external_code_mappings ADD COLUMN archive_previous_active INTEGER',
    'ALTER TABLE integration_connections ADD COLUMN archived_at VARCHAR(40)',
    'ALTER TABLE integration_connections ADD COLUMN archive_previous_active INTEGER',
    'CREATE TABLE IF NOT EXISTS integration_archive_events (id VARCHAR(64) PRIMARY KEY, tenant_id VARCHAR(64) NOT NULL, company_id VARCHAR(64) NOT NULL, record_id VARCHAR(64) NOT NULL, record_kind VARCHAR(20) NOT NULL, action VARCHAR(20) NOT NULL, reason VARCHAR(400) NOT NULL, actor_id VARCHAR(64) NOT NULL, occurred_at VARCHAR(40) NOT NULL)'
  ],run:async(q,provider)=>{
    if(provider!=='sqlite')return;
    await q("CREATE TRIGGER integration_archive_events_no_update BEFORE UPDATE ON integration_archive_events BEGIN SELECT RAISE(ABORT, 'Archive events are append-only'); END");
    await q("CREATE TRIGGER integration_archive_events_no_delete BEFORE DELETE ON integration_archive_events BEGIN SELECT RAISE(ABORT, 'Archive events are append-only'); END");
  }},
  orgAdminPrincipalMigration,
  orgIntegrationArchiveMigration,
  orgArchiveLockMigration,
  orgArchiveSessionMigration,
  orgAdminProvisionMigration,
  orgAdminSidMigration,
  orgLoginStatusMigration,
  auditEventsImmutableMigration,
  companyMappingReadMigration,
  companyMappingFilteredReadMigration,
  companyMappingOperationsMigration,
  companyUnmappedCandidatesMigration,
  personMappingWriteMigration,
  companyIntegrationHistoryMigration,
  companyDlqReadMigration,
  companyIntegrationConnectionsMigration,
  companyDlqAndExportOpsMigration,
  companySyncAndExportMigration,
  singleIdentityTenantMigration,
  singleIdentityCompanyEnrollmentMigration,
  singleIdentityRoleRevocationMigration,
  singleIdentityOffboardingMigration,
  singleIdentitySessionPruningMigration,
  singleIdentityManagerRevocationMigration,
  selfOvertimeMultiplierMigration
];
export const baselineStatements = statements;
// Default time zone for sites created automatically. Each site's time zone can be changed in Organization.
export const DEFAULT_TIME_ZONE=process.env.INATTEND_DEFAULT_TIME_ZONE||'Asia/Kolkata';
async function applyMigrations(query,transaction,provider){
  await query('CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, name VARCHAR(100) NOT NULL, applied_at VARCHAR(40) NOT NULL)');
  const applied=new Set((await query('SELECT version FROM schema_migrations')).map(r=>Number(r.version)));
  for(const m of migrations){
    if(applied.has(m.version))continue;
    await transaction(async q=>{for(const statement of m.statements)await q(statement);if(m.run)await m.run(q,provider);await q('INSERT INTO schema_migrations(version,name,applied_at) VALUES(?,?,?)',[m.version,m.name,new Date().toISOString()])});
  }
  return Math.max(...migrations.map(m=>m.version));
}

export async function openDatabase({provider='sqlite', url, sqlitePath='.data/inattend.db', companyConnections, bootstrapUrl, schemaMode='migrate', trustedTenantRouting=false, singleIdentityCompanyIds}={}) {
  if (!SUPPORTED_DB_PROVIDERS.includes(provider)) throw new Error(`DB_PROVIDER must be one of: ${SUPPORTED_DB_PROVIDERS.join(', ')}.`);
  if (provider !== 'sqlite' && !url) throw new Error('DATABASE_URL is required for the selected provider.');
  if(!['migrate','verify'].includes(schemaMode))throw new Error('Invalid database schema mode.');
  let db, pool, bootstrapPool, mssqlMod, pgMod;
  const companyPools=new Map();
  const mssqlCompanyPools=new Map();
  if(provider==='mssql'&&(companyConnections||bootstrapUrl))mssqlMod=(await import('mssql')).default;
  const {createCompanyConnectionResolver}=await import('./db-company-connections.js');
  const singleIdentityRouting=singleIdentityCompanyIds!==undefined;
  if(singleIdentityRouting&&(provider!=='mssql'||!trustedTenantRouting||companyConnections||bootstrapUrl))throw new Error('Invalid single-identity database configuration.');
  const {createSingleIdentityCompanyResolver}=await import('./mssql-single-identity-routing.js');
  const resolveCompanyConnection=singleIdentityRouting
    ?createSingleIdentityCompanyResolver({connection:url,companyIds:singleIdentityCompanyIds})
    :createCompanyConnectionResolver({provider,baseUrl:url,raw:companyConnections,parseMssql:mssqlMod?.ConnectionPool.parseConnectionString.bind(mssqlMod.ConnectionPool)});
  if(bootstrapUrl){
    if(!['postgres','mssql'].includes(provider))throw new Error('Bootstrap database connections require PostgreSQL or SQL Server.');
    let configured;try{configured=companyConnections?JSON.parse(companyConnections):{}}catch{throw new Error('Company database connection configuration is invalid.')}
    let bootstrapId;do{bootstrapId=randomUUID()}while(Object.hasOwn(configured,bootstrapId));
    createCompanyConnectionResolver({provider,baseUrl:url,raw:JSON.stringify({...configured,[bootstrapId]:bootstrapUrl}),parseMssql:mssqlMod?.ConnectionPool.parseConnectionString.bind(mssqlMod.ConnectionPool)});
  }
  if(trustedTenantRouting&&(!['postgres','mssql'].includes(provider)||!resolveCompanyConnection))throw new Error('Trusted tenant routing requires company-specific PostgreSQL or SQL Server principals.');
  if(trustedTenantRouting&&!bootstrapUrl&&!singleIdentityRouting)throw new Error('Trusted tenant routing requires a separate bootstrap database identity.');
  if (provider === 'sqlite') {
    if (sqlitePath !== ':memory:') mkdirSync(dirname(resolve(sqlitePath)),{recursive:true});
    db = new DatabaseSync(sqlitePath); db.exec('PRAGMA foreign_keys=ON'); db.exec('PRAGMA busy_timeout=5000');
    if (sqlitePath !== ':memory:') {
      db.exec('PRAGMA journal_mode=WAL');
      db.exec('PRAGMA synchronous=NORMAL');
    }
    const formatters=new Map();db.function('inattend_local_day',{deterministic:true},(instant,zone)=>{try{if(!formatters.has(zone))formatters.set(zone,new Intl.DateTimeFormat('en-CA',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit'}));return formatters.get(zone).format(new Date(instant))}catch{return null}});
  } else if (provider === 'postgres') {
    const { default: pg } = await import('pg');
    pgMod=pg;
    pool = new pg.Pool({connectionString:url});
    if(bootstrapUrl)bootstrapPool=new pg.Pool({connectionString:bootstrapUrl,max:3});
  } else if (provider === 'mssql') {
    if(!mssqlMod)mssqlMod=(await import('mssql')).default;
    pool = new mssqlMod.ConnectionPool(url);
    await pool.connect();
    if(bootstrapUrl){bootstrapPool=new mssqlMod.ConnectionPool(bootstrapUrl);try{await bootstrapPool.connect()}catch(error){await pool.close();throw error}}
  } else {
    const { default: mysql } = await import('mysql2/promise');
    pool = mysql.createPool(url);
  }
  const sql = text => translateSqlForProvider(provider, text);
  const execute = async (connection,text,args=[]) => {
    if (provider === 'sqlite') {
      const s=db.prepare(text);
      return /^\s*(SELECT|PRAGMA)/i.test(text) ? s.all(...args) : s.run(...args);
    }
    if (provider === 'mssql') {
      const req = connection instanceof mssqlMod.Transaction ? new mssqlMod.Request(connection) : connection.request();
      for (let i = 0; i < args.length; i++) req.input(`p${i}`, args[i] === undefined ? null : args[i]);
      const result = await req.query(sql(text));
      return result.recordset || [];
    }
    const result=await connection.query(sql(text),args);
    return provider === 'postgres' ? result.rows : result[0];
  };
  let lock=Promise.resolve();
  const exclusive=async fn=>{let release;const previous=lock;lock=new Promise(resolve=>{release=resolve});await previous;try{return await fn()}finally{release()}};
  const query=(text,args=[])=>provider==='sqlite'?exclusive(()=>execute(null,text,args)):execute(pool,text,args);
  const transaction=async fn=>{
    if(provider==='sqlite') {
      return exclusive(async()=>{try { db.exec('BEGIN IMMEDIATE'); const result=await fn((text,args)=>execute(null,text,args)); db.exec('COMMIT'); return result; }
      catch(error){try{db.exec('ROLLBACK')}catch{} throw error}});
    }
    if (provider === 'mssql') {
      const tx = new mssqlMod.Transaction(pool);
      await tx.begin();
      try {
        const result = await fn((text, args) => execute(tx, text, args));
        await tx.commit();
        return result;
      } catch (error) {
        try { await tx.rollback(); } catch {}
        throw error;
      }
    }
    const conn=provider==='postgres'?await pool.connect():await pool.getConnection();
    try { await conn.query('BEGIN'); const result=await fn((text,args)=>execute(conn,text,args)); await conn.query('COMMIT'); return result; }
    catch(error){await conn.query('ROLLBACK');throw error} finally{conn.release()}
  };
  let schemaVersion;
  try{
    if(schemaMode==='verify')schemaVersion=await verifySchema(query,migrations);
    else{for(const statement of statements) await query(statement);schemaVersion=await applyMigrations(query,transaction,provider)}
  }catch(error){if(db)db.close();if(bootstrapPool){if(provider==='mssql')await bootstrapPool.close();else await bootstrapPool.end()}if(pool){if(provider==='mssql')await pool.close();else await pool.end()}throw error}
  const {createScopedTransaction,requireTrustedTenantForTransactions}=await import('./db-tenant-scope.js');
  const postgresPoolFor=config=>{if(!companyPools.has(config))companyPools.set(config,new pgMod.Pool({connectionString:config}));return companyPools.get(config)};
  const mssqlPoolFor=(config,company)=>{
    const key=JSON.stringify([config,company.toLowerCase()]);
    let entry=mssqlCompanyPools.get(key);
    if(!entry){
      const p=new mssqlMod.ConnectionPool(config);
      entry=p.connect().then(()=>p).catch(error=>{mssqlCompanyPools.delete(key);throw error});
      mssqlCompanyPools.set(key,entry);
    }
    return entry;
  };
  const tenantResolutionTransaction=createScopedTransaction({provider,transaction,execute,pool,connectionConfig:url,driver:mssqlMod,resolveCompanyConnection,postgresPoolFor,mssqlPoolFor,singleIdentityRouting});
  const scopedTransaction=requireTrustedTenantForTransactions(tenantResolutionTransaction,trustedTenantRouting);
  const {resolveTrustedTenant,resolveSingleIdentityTenant}=await import('./db-trusted-tenant.js');
  const {createSingleIdentityInventoryRefresh}=await import('./mssql-single-identity-inventory.js');
  const anchorCompany=singleIdentityRouting?resolveCompanyConnection.companyIds()[0]:null;
  const refreshCompanyInventory=singleIdentityRouting?createSingleIdentityInventoryRefresh({
    connection:url,anchorCompany,
    queryCompanies:()=>query('SELECT TOP (1001) id FROM dbo.companies ORDER BY id'),
    resolveAnchorTenant:()=>tenantResolutionTransaction({company_id:anchorCompany,companies:[anchorCompany]},q=>resolveSingleIdentityTenant(q,anchorCompany)),
    resolveCandidateTenant:(company,resolver)=>{
      const tx=createScopedTransaction({provider,transaction,execute,pool,connectionConfig:url,driver:mssqlMod,resolveCompanyConnection:resolver,postgresPoolFor,singleIdentityRouting:true});
      return tx({company_id:company,companies:[company]},q=>resolveSingleIdentityTenant(q,company,{allowUnmapped:true}));
    },
    replace:ids=>resolveCompanyConnection.replaceCompanyIds(ids)
  }):null;
  const {discoverySql}=await import('./bootstrap-discovery.js');
  return {
    provider,
    sqlitePath: provider === 'sqlite' ? sqlitePath : null,
    supportedProviders: SUPPORTED_DB_PROVIDERS,
    query,
    bootstrapIsSeparate:Boolean(bootstrapPool),
    bootstrapQuery:(operation,args=[])=>{const statement=discoverySql(operation,provider);return bootstrapPool?execute(bootstrapPool,statement,args):query(statement,args)},
    bootstrapSetupState:provider==='mssql'?()=>bootstrapPool?execute(bootstrapPool,'EXEC dbo.inattend_bootstrap_setup_state',[]):query('EXEC dbo.inattend_bootstrap_setup_state',[]):null,
    transaction,
    scopedTransaction,
    configuredCompanyIds:resolveCompanyConnection?.companyIds,
    trustedTenantRouting,
    singleIdentityRouting,
    refreshCompanyInventory,
    resolveTrustedCompanyTenant:trustedTenantRouting?(identity=>tenantResolutionTransaction(identity,q=>singleIdentityRouting?resolveSingleIdentityTenant(q,identity.company_id):resolveTrustedTenant(q,provider))):null,
    schemaVersion,
    backupTo: provider === 'sqlite' ? async destPath => {
      if (sqlitePath === ':memory:') throw Object.assign(new Error('In-memory SQLite databases cannot be snapshotted to disk.'), { status: 400 });
      const escaped = String(destPath).replace(/'/g, "''");
      return exclusive(async () => {
        db.exec(`VACUUM INTO '${escaped}'`);
      });
    } : null,
    close:async()=>{
      await Promise.all([
        ...[...companyPools.values()].map(p=>p.end()),
        ...[...mssqlCompanyPools.values()].map(p=>p.then(pool=>pool.close(),()=>{})),
      ]);
      if(db)db.close();
      if(bootstrapPool){if(provider==='mssql')await bootstrapPool.close();else await bootstrapPool.end()}
      if(pool){
        if(provider==='mssql') await pool.close();
        else await pool.end();
      }
    }
  };
}
