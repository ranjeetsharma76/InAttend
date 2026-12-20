import {inspectTenantFlagForeignKeys,assessTenantFlagForeignKeys} from './tenantFkCatalog.js';

// A read-only inventory. Shared rows, legacy-company keys, FK constraints and
// collisions require an explicit, audited migration and rollback plan.
export const TENANT_KEYED_TABLES = [
  'tenant_module_flags', 'tenant_module_flags_v2', 'onboarding_progress', 'digest_configs',
  'digest_delivery_logs', 'integration_connections', 'external_code_mappings',
  'sealed_export_runs', 'bulk_shift_change_batches', 'custom_field_definitions',
  'integration_sync_runs', 'module_flag_audit',
];
const UNIQUE_KEYS = {
  tenant_module_flags:['company_id','module_key'],
  tenant_module_flags_v2:['company_id','module_key'],
  onboarding_progress:['company_id'],
  digest_configs:['company_id'],
  digest_delivery_logs:['idempotency_key'],
  external_code_mappings:['company_id','external_source','category','external_code'],
  custom_field_definitions:['company_id','slot_key'],
};
const SHARED_UNIQUE_KEYS = {
  tenant_module_flags:['module_key'],
  tenant_module_flags_v2:['module_key'],
  external_code_mappings:['external_source','category','external_code'],
};
const TENANT_FOREIGN_KEYS = [
  {table:'tenant_module_flags',column:'tenant_id',constraint:'fk_tmf_tenant',references:'companies(id)'},
];
const NOT_CHECKED = [
  'Live database catalog inspection for foreign keys (fk_tmf_tenant is checked from static schema metadata, not queried dynamically).',
  'Whether the audit identity can see all company and tenant rows despite row-level security.',
  'Provisioning of inattend_company_principal_grants and distinct per-company database logins.',
  'Active PostgreSQL/SQL Server RLS policies, least-privilege runtime grants, and NOBYPASSRLS enforcement.',
  'Replacement or scoping of remaining hard-delete (DELETE FROM) workflows.',
];

export function isStrictAssessmentBlocked(report){
  return !report?.dataChecksClean||!Array.isArray(report.blockers)||report.blockers.length>0||
    !Array.isArray(report.notChecked)||report.notChecked.length>0;
}

export function assessReconciliationBlockers(tables, tenantForeignKeys = TENANT_FOREIGN_KEYS, registry = null) {
  const dataBlockers = [];
  const schemaBlockers = [];
  if(registry?.unassigned>0)dataBlockers.push(`companies: ${registry.unassigned} company(s) have no tenant membership.`);
  if(registry?.inactive>0)dataBlockers.push(`companies: ${registry.inactive} company(s) reference a missing or inactive tenant.`);
  for (const row of tables) {
    if (row.missingTenantRows > 0) dataBlockers.push(`${row.table}: ${row.missingTenantRows} row(s) have a missing tenant_id.`);
    if (row.orphanCompanyRows > 0) dataBlockers.push(`${row.table}: ${row.orphanCompanyRows} row(s) reference a missing company.`);
    if (row.sharedRows > 0) dataBlockers.push(`${row.table}: ${row.sharedRows} shared (company_id IS NULL) row(s) require explicit tenant ownership approval.`);
    if (row.sharedUnregisteredRows > 0) dataBlockers.push(`${row.table}: ${row.sharedUnregisteredRows} shared row(s) reference an unregistered or suspended tenant_id.`);
    if (row.unprovisionedRows > 0) dataBlockers.push(`${row.table}: ${row.unprovisionedRows} company-owned row(s) have missing or suspended tenant membership.`);
    if (row.mismatchedRows > 0) dataBlockers.push(`${row.table}: ${row.mismatchedRows} row(s) have tenant_id differing from active registry membership.`);
    if (row.legacyCompanyOnlyTenantRows > 0) dataBlockers.push(`${row.table}: ${row.legacyCompanyOnlyTenantRows} row(s) use a legacy companies(id) as tenant_id without an active registry entry.`);
    if (row.collisionRows > 0) dataBlockers.push(`${row.table}: ${row.collisionRows} potential company-owned unique-key collision(s) detected.`);
    if (row.sharedCollisionRows > 0) dataBlockers.push(`${row.table}: ${row.sharedCollisionRows} shared-row unique-key collision(s) across distinct tenant_ids detected.`);
  }
  for (const fk of tenantForeignKeys) {
    schemaBlockers.push(`${fk.table}: foreign key ${fk.constraint} (${fk.column} -> ${fk.references}) blocks non-company tenant UUIDs until migrated and live catalog metadata is verified.`);
  }
  return {
    dataChecksClean: dataBlockers.length === 0,
    dataBlockers,
    schemaBlockers,
    blockers: [...dataBlockers, ...schemaBlockers],
    notChecked: [...NOT_CHECKED],
  };
}

export async function inspectTenantDataReadiness(query,{provider}={}) {
  const [membership]=await query(`SELECT COUNT(*) AS total,
    COALESCE(SUM(CASE WHEN m.company_id IS NULL THEN 1 ELSE 0 END),0) AS unassigned,
    COALESCE(SUM(CASE WHEN m.company_id IS NOT NULL AND (t.id IS NULL OR t.status<>'Active') THEN 1 ELSE 0 END),0) AS inactive
    FROM companies c LEFT JOIN inattend_company_tenants m ON m.company_id=c.id
    LEFT JOIN inattend_tenants t ON t.id=m.tenant_id`,[]);
  const registry={companies:Number(membership.total),unassigned:Number(membership.unassigned),inactive:Number(membership.inactive)};
  const tables = [];
  for (const table of TENANT_KEYED_TABLES) {
    const [row] = await query(`SELECT COUNT(*) AS total,
      COALESCE(SUM(CASE WHEN d.company_id IS NULL THEN 1 ELSE 0 END),0) AS shared_rows,
      COALESCE(SUM(CASE WHEN d.company_id IS NULL AND lc.id IS NOT NULL THEN 1 ELSE 0 END),0) AS shared_legacy_company_rows,
      COALESCE(SUM(CASE WHEN d.company_id IS NULL AND rt.id IS NULL THEN 1 ELSE 0 END),0) AS shared_unregistered_rows,
      COALESCE(SUM(CASE WHEN d.tenant_id IS NULL OR TRIM(d.tenant_id)='' THEN 1 ELSE 0 END),0) AS missing_tenant_rows,
      COALESCE(SUM(CASE WHEN d.company_id IS NOT NULL AND owner_company.id IS NULL THEN 1 ELSE 0 END),0) AS orphan_company_rows,
      COALESCE(SUM(CASE WHEN d.company_id IS NOT NULL AND lc.id IS NOT NULL AND rt.id IS NULL THEN 1 ELSE 0 END),0) AS legacy_company_only_tenant_rows,
      COALESCE(SUM(CASE WHEN d.company_id IS NOT NULL AND (m.company_id IS NULL OR t.status IS NULL OR t.status<>'Active') THEN 1 ELSE 0 END),0) AS unprovisioned_rows,
      COALESCE(SUM(CASE WHEN d.company_id IS NOT NULL AND t.status='Active' AND d.tenant_id<>m.tenant_id THEN 1 ELSE 0 END),0) AS mismatched_rows
      FROM ${table} d LEFT JOIN companies owner_company ON owner_company.id=d.company_id
      LEFT JOIN inattend_company_tenants m ON m.company_id=d.company_id
      LEFT JOIN inattend_tenants t ON t.id=m.tenant_id
      LEFT JOIN companies lc ON lc.id=d.tenant_id
      LEFT JOIN inattend_tenants rt ON rt.id=d.tenant_id AND rt.status='Active'`, []);
    let collisionRows=null;
    if(UNIQUE_KEYS[table]){
      const match=UNIQUE_KEYS[table].map(key=>`o.${key}=d.${key}`).join(' AND ');
      const [collisions]=await query(`SELECT COUNT(*) AS collision_rows FROM ${table} d
        JOIN inattend_company_tenants m ON m.company_id=d.company_id
        JOIN inattend_tenants t ON t.id=m.tenant_id AND t.status='Active'
        WHERE d.tenant_id<>m.tenant_id AND EXISTS (SELECT 1 FROM ${table} o
          JOIN inattend_company_tenants om ON om.company_id=o.company_id
          JOIN inattend_tenants ot ON ot.id=om.tenant_id AND ot.status='Active'
          WHERE o.id<>d.id AND om.tenant_id=m.tenant_id AND ${match})`,[]);
      collisionRows=Number(collisions.collision_rows);
    }
    let sharedCollisionRows=null;
    if(SHARED_UNIQUE_KEYS[table]){
      const match=SHARED_UNIQUE_KEYS[table].map(key=>`o.${key}=d.${key}`).join(' AND ');
      const [sharedCollisions]=await query(`SELECT COUNT(*) AS collision_rows FROM ${table} d
        WHERE d.company_id IS NULL AND EXISTS (SELECT 1 FROM ${table} o
          WHERE o.company_id IS NULL AND o.id<>d.id AND o.tenant_id<>d.tenant_id AND ${match})`,[]);
      sharedCollisionRows=Number(sharedCollisions.collision_rows);
    }
    tables.push({table, total:Number(row.total), sharedRows:Number(row.shared_rows),
      missingTenantRows:Number(row.missing_tenant_rows),orphanCompanyRows:Number(row.orphan_company_rows),
      sharedLegacyCompanyRows:Number(row.shared_legacy_company_rows),sharedUnregisteredRows:Number(row.shared_unregistered_rows),
      legacyCompanyOnlyTenantRows:Number(row.legacy_company_only_tenant_rows),
      unprovisionedRows:Number(row.unprovisioned_rows), mismatchedRows:Number(row.mismatched_rows),
      collisionRows,sharedCollisionRows});
  }
  const assessment = assessReconciliationBlockers(tables,TENANT_FOREIGN_KEYS,registry);
  let tenantForeignKeys=TENANT_FOREIGN_KEYS,catalogInspection='not-performed';
  if(provider){
    const catalog=await inspectTenantFlagForeignKeys(query,provider);
    tenantForeignKeys=catalog.rows;catalogInspection=catalog.visibilityVerified?'performed':'insufficient-visibility';
    assessment.schemaBlockers=assessTenantFlagForeignKeys(catalog,provider);
    assessment.blockers=[...assessment.dataBlockers,...assessment.schemaBlockers];
    if(catalog.visibilityVerified)assessment.notChecked=assessment.notChecked.filter(x=>!x.startsWith('Live database catalog inspection'));
  }
  return {
    tables,registry,
    tenantForeignKeys,catalogInspection,
    dataChecksClean: assessment.dataChecksClean,
    dataBlockers: assessment.dataBlockers,
    schemaBlockers: assessment.schemaBlockers,
    blockers: assessment.blockers,
    notChecked: assessment.notChecked,
    note:'Read-only data assessment of visible rows across 12 non-registry tenant-keyed tables. dataChecksClean=true is NOT authorization to enable RLS or cut over trusted tenant routing; full audit visibility, other schema constraints, database principals, policies, grants and hard-delete paths require independent verification.',
  };
}
