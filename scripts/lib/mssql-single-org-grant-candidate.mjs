// Review/test candidate only. Does not connect, deploy, or approve a production gate.
import { SINGLE_ORG_UNSCOPED_LEGACY_CLEANUP } from '../../server/mssql-single-org-legacy-cleanup.js';
const id=value=>{
 if(typeof value!=='string'||!/^[A-Za-z0-9_.-]{1,128}$/.test(value))throw new Error('Invalid SQL principal.');
 return `[${value}]`;
};
export const SINGLE_ORG_WORKFLOW_GRANTS=Object.freeze({
 SELECT:Object.freeze(['schema_migrations','companies','users','sessions','employee_accounts','employees','role_assignments','user_mfa','company_ip_allowlist','company_security_policies','tenant_module_flags','inattend_single_org_module_flags','company_settings','employments','employee_assignments','sites','org_masters','punches','site_time_zones','leave_requests','leave_types','leave_calendars','leave_holidays','custom_field_definitions','reporting_lines','approval_delegations','overtime_requests','overtime_approvals','leave_ledger','api_idempotency_keys','comp_off_requests','leave_encashment_requests','password_reset_tokens','active_shift_rosters','inattend_company_scope_authorized','inattend_tenant_scope_authorized','inattend_resolved_tenant']),
 INSERT:Object.freeze(['sessions','audit_events','api_idempotency_keys','leave_ledger','leave_types','comp_off_requests','leave_encashment_requests','password_reset_tokens','sites','site_time_zones','leave_holidays','leave_calendars','inattend_single_org_module_flags']),
 UPDATE:Object.freeze(['sessions','companies','comp_off_requests','leave_encashment_requests','password_reset_tokens','sites','leave_calendars','leave_requests','inattend_single_org_module_flags']),
 EXECUTE:Object.freeze(['inattend_revoke_session','inattend_revoke_user_sessions','inattend_scoped_invalidate_password_resets','inattend_scoped_revoke_role_assignment','inattend_scoped_revoke_user_role_grant','inattend_scoped_delete_device_employee_mappings'])
});
export const SINGLE_ORG_BOOTSTRAP_EXECUTE=Object.freeze(['login','session','logout','roleCompanies','reset','device','recoveryUsername','recoveryEmail','alertCompanies','digestEmail','digestWhatsapp'].map(x=>`inattend_company_discover_${x}`));
export const SINGLE_ORG_FORBIDDEN_RUNTIME_PROCS=SINGLE_ORG_UNSCOPED_LEGACY_CLEANUP;
const forbiddenSet=new Set(SINGLE_ORG_FORBIDDEN_RUNTIME_PROCS.map(x=>x.toLowerCase()));
for(const proc of SINGLE_ORG_WORKFLOW_GRANTS.EXECUTE){
 if(forbiddenSet.has(proc.toLowerCase()))throw new Error(`Forbidden legacy cleanup procedure in grant candidate: ${proc}`);
}

export function buildSingleOrgGrantCandidate({runtime,bootstrap,includeSetupState=false}){
 const run=id(runtime),boot=id(bootstrap);
 if(runtime.toLowerCase()===bootstrap.toLowerCase())throw new Error('Bootstrap and runtime must differ.');
 if(typeof includeSetupState!=='boolean')throw new Error('Invalid setup-state grant selection.');
 const sql=[];
 for(const [permission,objects] of Object.entries(SINGLE_ORG_WORKFLOW_GRANTS))for(const object of objects)sql.push(`GRANT ${permission} ON OBJECT::dbo.[${object}] TO ${run};`);
 sql.push(`GRANT UPDATE ([password_hash]) ON OBJECT::dbo.[users] TO ${run};`);
 for(const object of ['inattend_company_scope_authorized','inattend_tenant_scope_authorized','inattend_resolved_tenant'])sql.push(`GRANT SELECT ON OBJECT::dbo.[${object}] TO ${boot};`);
 for(const object of ['users','sessions','role_assignments'])sql.push(`GRANT VIEW DEFINITION ON OBJECT::dbo.[${object}] TO ${boot};`);
 for(const object of SINGLE_ORG_BOOTSTRAP_EXECUTE)sql.push(`GRANT EXECUTE ON OBJECT::dbo.[${object}] TO ${boot};`);
 if(includeSetupState)sql.push(`GRANT EXECUTE ON OBJECT::dbo.[inattend_bootstrap_setup_state] TO ${boot};`);
 return sql;
}
