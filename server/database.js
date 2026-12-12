import { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import pg from 'pg';
import mysql from 'mysql2/promise';
import {sealedTimeMatch} from './sealed-time.js';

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
  ],run:async(q,provider)=>{if(provider!=='sqlite')return;for(const table of ['payroll_site_signoff_policies','payroll_site_signoffs','payroll_site_signoff_withdrawals'])for(const op of ['UPDATE','DELETE'])await q(`CREATE TRIGGER ${table}_no_${op.toLowerCase()} BEFORE ${op} ON ${table} BEGIN SELECT RAISE(ABORT, 'Site sign-off records are immutable'); END`);for(const table of ['payroll_site_signoff_policies','payroll_site_signoffs'])await q(`CREATE TRIGGER ${table}_closing_only BEFORE INSERT ON ${table} WHEN NOT EXISTS (SELECT 1 FROM payroll_reconciliation r WHERE r.draft_id=NEW.draft_id AND r.company_id=NEW.company_id AND r.state='Closing') BEGIN SELECT RAISE(ABORT, 'Site sign-off requires reconciliation'); END`);await q("CREATE TRIGGER site_signoff_withdrawal_closing_only BEFORE INSERT ON payroll_site_signoff_withdrawals WHEN NOT EXISTS (SELECT 1 FROM payroll_site_signoffs s JOIN payroll_reconciliation r ON r.draft_id=s.draft_id AND r.company_id=s.company_id AND r.state='Closing' WHERE s.id=NEW.signoff_id AND s.company_id=NEW.company_id) BEGIN SELECT RAISE(ABORT, 'Site sign-off requires reconciliation'); END")}}
];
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

export async function openDatabase({provider='sqlite', url, sqlitePath='.data/inattend.db'}={}) {
  if (!['sqlite','postgres','mysql'].includes(provider)) throw new Error('DB_PROVIDER must be sqlite, postgres or mysql.');
  if (provider !== 'sqlite' && !url) throw new Error('DATABASE_URL is required for the selected provider.');
  let db, pool;
  if (provider === 'sqlite') {
    if (sqlitePath !== ':memory:') mkdirSync(dirname(resolve(sqlitePath)),{recursive:true});
    db = new DatabaseSync(sqlitePath); db.exec('PRAGMA foreign_keys=ON'); db.exec('PRAGMA busy_timeout=5000');
    const formatters=new Map();db.function('inattend_local_day',{deterministic:true},(instant,zone)=>{try{if(!formatters.has(zone))formatters.set(zone,new Intl.DateTimeFormat('en-CA',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit'}));return formatters.get(zone).format(new Date(instant))}catch{return null}});
  } else if (provider === 'postgres') pool = new pg.Pool({connectionString:url});
  else pool = mysql.createPool(url);
  const sql = text => provider === 'postgres' ? text.replace(/\?/g,(_,i)=>'$'+(text.slice(0,i).match(/\?/g)?.length+1||1)) : text;
  const execute = async (connection,text,args=[]) => {
    if (provider === 'sqlite') { const s=db.prepare(text); return /^\s*(SELECT|PRAGMA)/i.test(text) ? s.all(...args) : s.run(...args); }
    const result=await connection.query(sql(text),args); return provider === 'postgres' ? result.rows : result[0];
  };
  let lock=Promise.resolve();
  const exclusive=async fn=>{let release;const previous=lock;lock=new Promise(resolve=>{release=resolve});await previous;try{return await fn()}finally{release()}};
  const query=(text,args=[])=>provider==='sqlite'?exclusive(()=>execute(null,text,args)):execute(pool,text,args);
  const transaction=async fn=>{
    if(provider==='sqlite') {
      return exclusive(async()=>{try { db.exec('BEGIN IMMEDIATE'); const result=await fn((text,args)=>execute(null,text,args)); db.exec('COMMIT'); return result; }
      catch(error){try{db.exec('ROLLBACK')}catch{} throw error}});
    }
    const conn=provider==='postgres'?await pool.connect():await pool.getConnection();
    try { await conn.query('BEGIN'); const result=await fn((text,args)=>execute(conn,text,args)); await conn.query('COMMIT'); return result; }
    catch(error){await conn.query('ROLLBACK');throw error} finally{conn.release()}
  };
  for(const statement of statements) await query(statement);
  const schemaVersion=await applyMigrations(query,transaction,provider);
  return {provider,query,transaction,schemaVersion,close:async()=>{if(db)db.close();if(pool)await pool.end()}};
}
