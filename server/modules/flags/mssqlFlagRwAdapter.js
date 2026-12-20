// Routes SQL Server queries targeting the 5 DENY ... TO public module-flags
// tables through the narrowly scoped SPVC-signed procedures from migration 0102.
// Non-denied tables (companies, module_flag_audit, tenant_module_flags, audit_events)
// pass through unchanged under the maintenance identity's explicit minimal grants.
export function wrapMssqlFlagRw(q) {
  return (sql, args = []) => {
    const s = String(sql).trim();
    if (s === "SELECT m.company_id,m.tenant_id FROM inattend_company_tenants m JOIN inattend_tenants t ON t.id=m.tenant_id WHERE t.status='Active' ORDER BY m.company_id") {
      return q('EXEC dbo.inattend_fm_read_memberships', []);
    }
    if (s === 'SELECT id,tenant_id,company_id,module_key,is_entitled,is_enabled,mode_code,effective_from,disabled_reason,row_version,updated_by,updated_at FROM tenant_module_flags_v2 ORDER BY id') {
      return q('EXEC dbo.inattend_fm_read_staged_flags', []);
    }
    if (s.startsWith('INSERT INTO tenant_module_flags_v2(')) {
      return q('EXEC dbo.inattend_fm_insert_staged_flag ?,?,?,?,?,?,?,?,?,?,?,?', args);
    }
    if (s.startsWith('INSERT INTO module_flag_cutover_checkpoints(')) {
      return q('EXEC dbo.inattend_fm_insert_checkpoint ?,?,?,?,?,?,?', args);
    }
    if (s === 'SELECT legacy_json,staged_json,membership_json FROM module_flag_cutover_checkpoints WHERE id=?') {
      return q('EXEC dbo.inattend_fm_read_checkpoint ?', args);
    }
    if (s === "SELECT id FROM module_flag_cutover_events WHERE checkpoint_id=? AND event_type='CUTOVER'") {
      return q("EXEC dbo.inattend_fm_has_cutover_event ?, N'CUTOVER'", args);
    }
    if (s === "SELECT id FROM module_flag_cutover_events WHERE checkpoint_id=? AND event_type='ROLLBACK'") {
      return q("EXEC dbo.inattend_fm_has_cutover_event ?, N'ROLLBACK'", args);
    }
    if (s.startsWith('INSERT INTO module_flag_cutover_events(')) {
      return q('EXEC dbo.inattend_fm_insert_cutover_event ?,?,?,?,?,?,?', args);
    }
    return q(sql, args);
  };
}
