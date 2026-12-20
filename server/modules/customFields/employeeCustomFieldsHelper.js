import { CF_SLOTS, filterCustomFieldsForWorkspace } from '../../../shared/imports/customFieldValidator.js';

const MASTERED_PROFILE_FIELDS = [
  'employeeNumber', 'firstName', 'lastName', 'displayName', 'email', 'dateOfBirth', 'birthday',
];

export function isManagerWorkspaceScope(user, reqQuery) {
  const scope = String(reqQuery?.workspace || reqQuery?.scope || '').toLowerCase();
  if (scope === 'manager') return true;
  return !user.permissions.includes('people.read');
}

export async function loadCompanyCustomFieldDefs(q, companyId) {
  return q(
    `SELECT id, slot_key, label, data_type, select_options_json, is_enabled, is_required,
            show_in_heatmap_filter, show_in_manager_workspace, is_sensitive_masked,
            include_in_export, row_version, updated_at
     FROM custom_field_definitions
     WHERE company_id=?
     ORDER BY slot_key ASC`,
    [companyId]
  );
}

export async function loadEmployeeCustomValuesRow(q, companyId, employeeId) {
  const cols = CF_SLOTS.join(', ');
  const rows = await q(
    `SELECT id, external_source, external_id_type, external_person_id, external_synced_at,
            payroll_code, worker_type, base_site_code, work_site_code, cost_center_code,
            ${cols}
     FROM employees
     WHERE id=? AND company_id=?`,
    [employeeId, companyId]
  );
  return rows[0] || null;
}

export async function buildEmployeeExtras(q, user, employeeId, reqQuery) {
  const c = user.company_id;
  const managerScoped = isManagerWorkspaceScope(user, reqQuery);
  const defs = await loadCompanyCustomFieldDefs(q, c);
  const empRow = await loadEmployeeCustomValuesRow(q, c, employeeId);
  const relationships = await q(
    `SELECT pr.id, pr.relationship_type, pr.source, pr.effective_from,
            m.id AS manager_employee_id, m.display_name AS manager_name,
            m.email AS manager_email, m.employee_number AS manager_code
     FROM person_relationships pr
     JOIN employees m ON m.id=pr.manager_employee_id AND m.company_id=pr.company_id
     WHERE pr.company_id=? AND pr.employee_id=? AND pr.effective_to IS NULL
     ORDER BY pr.relationship_type, m.display_name`,
    [c, employeeId]
  );

  const customFields = filterCustomFieldsForWorkspace(defs, empRow, {
    isManagerWorkspace: managerScoped,
    revealAllowed: false,
  });

  const externalSource = empRow ? {
    source: empRow.external_source || 'LOCAL',
    idType: empRow.external_id_type || null,
    externalPersonId: empRow.external_person_id || null,
    syncedAt: empRow.external_synced_at || null,
    payrollCode: empRow.payroll_code || null,
    workerType: empRow.worker_type || null,
    baseSiteCode: empRow.base_site_code || null,
    workSiteCode: empRow.work_site_code || null,
    costCenterCode: empRow.cost_center_code || null,
    isExternallyMastered: Boolean(empRow.external_source && empRow.external_source !== 'LOCAL'),
  } : null;

  return { customFields, externalSource, relationships };
}

export function checkExternalMasterProfileLock(curEmp, incomingBody) {
  const ext = curEmp?.external_source || 'LOCAL';
  if (ext === 'LOCAL') return;

  const changedLocked = [];
  if (incomingBody.employeeNumber !== undefined && incomingBody.employeeNumber !== curEmp.employee_number) changedLocked.push('employeeNumber');
  if (incomingBody.firstName !== undefined && (incomingBody.firstName || null) !== (curEmp.first_name || null)) changedLocked.push('firstName');
  if (incomingBody.lastName !== undefined && (incomingBody.lastName || null) !== (curEmp.last_name || null)) changedLocked.push('lastName');
  if (incomingBody.displayName !== undefined && incomingBody.displayName !== curEmp.display_name) changedLocked.push('displayName');
  if (incomingBody.email !== undefined && incomingBody.email.toLowerCase() !== String(curEmp.email || '').toLowerCase()) changedLocked.push('email');
  if (incomingBody.dateOfBirth !== undefined && (incomingBody.dateOfBirth || null) !== (curEmp.date_of_birth || null)) changedLocked.push('dateOfBirth');
  if (incomingBody.birthday !== undefined && (incomingBody.birthday || null) !== (curEmp.birthday_mmdd || null)) changedLocked.push('birthday');

  // Also reject explicit attempts to write mastered fields even if matching, if any non-local field was sent
  const sentLocked = MASTERED_PROFILE_FIELDS.filter(f => incomingBody[f] !== undefined && changedLocked.includes(f));
  if (sentLocked.length > 0) {
    throw Object.assign(
      new Error(`HR-mastered fields (${sentLocked.join(', ')}) are read-only because this employee is synced from ${ext}.`),
      { status: 403, code: 'FIELD_MASTERED_EXTERNALLY' }
    );
  }
}

export function checkExternalMasterPlacementLock(curEmp) {
  const ext = curEmp?.external_source || 'LOCAL';
  if (ext !== 'LOCAL') {
    throw Object.assign(
      new Error(`Organization placement and reporting manager are mastered by ${ext} and are read-only in inAttend.`),
      { status: 403, code: 'FIELD_MASTERED_EXTERNALLY' }
    );
  }
}

export async function getExportableCustomFields(q, companyId, isManagerWorkspace) {
  const defs = await loadCompanyCustomFieldDefs(q, companyId);
  return defs.filter(d => {
    if (!Number(d.is_enabled) || !Number(d.include_in_export)) return false;
    if (isManagerWorkspace && !Number(d.show_in_manager_workspace)) return false;
    return true;
  });
}
