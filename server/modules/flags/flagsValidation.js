import { z } from 'zod';
import { DEPLOYMENT_PROFILES, MODULE_BY_KEY, MODULE_CATALOG, PAYROLL_MODE_CODES } from '../../../shared/modules/catalogData.js';

export const moduleChangeSchema = z.object({
  enabled: z.boolean().optional(),
  modeCode: z.enum(PAYROLL_MODE_CODES).nullable().optional(),
  effectiveFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  disabledReason: z.string().trim().max(400).nullable().optional(),
}).strict();

export const adminSaveModulesSchema = z.object({
  scope: z.enum(['tenant', 'company']).optional().default('tenant'),
  companyId: z.string().uuid().optional().nullable(),
  profileId: z.string().trim().max(64).optional().nullable(),
  setupMode: z.enum(['simple', 'advanced']).optional(),
  changes: z.record(z.string().trim().max(64), moduleChangeSchema).optional().default({}),
  rowVersions: z.record(z.string().trim().max(64), z.number().int().min(1)).optional(),
  effectiveFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  acknowledgeWarnings: z.boolean().optional().default(false),
  reason: z.string().trim().min(1, 'Audit reason is required.').max(500),
}).strict();

export const validateChangesSchema = z.object({
  scope: z.enum(['tenant', 'company']).optional().default('tenant'),
  companyId: z.string().uuid().optional().nullable(),
  changes: z.record(z.string().trim().max(64), moduleChangeSchema).default({}),
}).strict();

export const updateEntitlementsSchema = z.object({
  entitlements: z.record(z.string().trim().max(64), z.boolean()),
  reason: z.string().trim().min(1).max(400).optional().default('Platform entitlement update'),
}).strict();

export function resolveProfileChanges(profileId, currentState) {
  const profile = DEPLOYMENT_PROFILES.find(p => p.id === profileId);
  if (!profile) {
    throw Object.assign(new Error(`Unknown deployment profile: ${profileId}`), { status: 400 });
  }
  const enableSet = new Set(profile.enable);
  const updates = {};
  const skippedUnentitled = [];

  for (const mod of MODULE_CATALOG) {
    if (mod.isCoreLocked) continue;
    const cur = currentState.byKey[mod.key];
    // Never auto-toggle MOD_ASSETS from a deployment profile
    if (mod.key === 'MOD_ASSETS') continue;
    if (mod.implementationStatus === 'PLANNED' && !cur?.isEntitled) continue;

    const wantEnabled = enableSet.has(mod.key);
    if (wantEnabled && !cur?.isEntitled) {
      skippedUnentitled.push({ moduleKey: mod.key, title: mod.title });
      continue;
    }
    if (mod.key === 'MOD_PAYROLL') {
      updates[mod.key] = {
        enabled: profile.payrollModeCode !== 'NONE',
        modeCode: profile.payrollModeCode,
      };
    } else {
      updates[mod.key] = { enabled: wantEnabled };
    }
  }
  return { profile, updates, skippedUnentitled };
}

export async function inspectModuleTransitionImpact(q, companyId, currentState, requestedChanges) {
  const blockers = [];
  const warnings = [];
  const cutoverRequired = [];

  for (const [key, patch] of Object.entries(requestedChanges || {})) {
    const mod = MODULE_BY_KEY[key];
    if (!mod) continue;
    const cur = currentState.byKey[key];
    const currentlyActive = Boolean(cur?.isEntitled && cur?.isEnabled && (key !== 'MOD_PAYROLL' || cur?.modeCode !== 'NONE'));

    let nextEnabled = patch.enabled !== undefined ? Boolean(patch.enabled) : Boolean(cur?.isEnabled);
    let nextMode = patch.modeCode !== undefined ? patch.modeCode : (cur?.modeCode || null);
    if (key === 'MOD_PAYROLL' && patch.modeCode === 'NONE') nextEnabled = false;
    if (key === 'MOD_PAYROLL' && patch.modeCode && patch.modeCode !== 'NONE' && patch.enabled === undefined) nextEnabled = true;

    const willDisable = currentlyActive && (!nextEnabled || (key === 'MOD_PAYROLL' && nextMode === 'NONE'));
    const willReEnable = !currentlyActive && nextEnabled && (key !== 'MOD_PAYROLL' || nextMode !== 'NONE');

    if (willDisable) {
      if (key === 'MOD_LEAVE') {
        const rows = await q(
          "SELECT (SELECT COUNT(*) FROM leave_requests WHERE company_id=? AND status IN ('Pending','L1 Approved')) AS leave,(SELECT COUNT(*) FROM holiday_requests WHERE company_id=? AND status='Pending') AS holidays",
          [companyId, companyId]
        ).catch(() => [{ leave: 0, holidays: 0 }]);
        const count = Number(rows[0]?.leave || 0) + Number(rows[0]?.holidays || 0);
        if (count > 0) {
          blockers.push({
            moduleKey: key,
            severity: 'blocking',
            count,
            message: `${count} pending leave or optional holiday request(s) must be decided or withdrawn before turning Leave off.`,
          });
        }
      } else if (key === 'MOD_OVERTIME') {
        const rows = await q("SELECT COUNT(*) AS n FROM overtime_approvals WHERE company_id=? AND status='Pending'", [companyId]).catch(() => [{ n: 0 }]);
        const count = Number(rows[0]?.n || 0);
        if (count > 0) {
          warnings.push({
            moduleKey: key,
            severity: 'warning',
            count,
            message: `${count} pending overtime approval(s) remain in queue; history will be preserved.`,
          });
        }
      } else if (key === 'MOD_ON_DUTY') {
        const rows = await q("SELECT COUNT(*) AS n FROM work_mode_requests WHERE company_id=? AND status='Pending'", [companyId]).catch(() => [{ n: 0 }]);
        const count = Number(rows[0]?.n || 0);
        if (count > 0) {
          warnings.push({
            moduleKey: key,
            severity: 'warning',
            count,
            message: `${count} pending On-Duty / WFH request(s) are awaiting manager review.`,
          });
        }
      } else if (key === 'MOD_PERIOD_CLOSE') {
        const rows = await q("SELECT COUNT(*) AS n FROM payroll_period_drafts WHERE company_id=? AND status IN ('Open','Closing','Reopened')", [companyId]).catch(() => [{ n: 0 }]);
        const count = Number(rows[0]?.n || 0);
        if (count > 0) {
          warnings.push({
            moduleKey: key,
            severity: 'warning',
            count,
            message: `${count} attendance period draft(s) are still Open/Closing and will become inaccessible until re-enabled.`,
          });
        }
      } else if (key === 'MOD_PAYROLL') {
        const runs = await q("SELECT COUNT(*) AS n FROM payroll_runs WHERE company_id=? AND status IN ('Draft','Approved')", [companyId]).catch(() => [{ n: 0 }]);
        const fnfs = await q("SELECT COUNT(*) AS n FROM fnf_settlements WHERE company_id=? AND status='Draft'", [companyId]).catch(() => [{ n: 0 }]);
        const revs = await q("SELECT COUNT(*) AS n FROM compensation_revisions WHERE company_id=? AND status IN ('Pending','L1 Approved')", [companyId]).catch(() => [{ n: 0 }]);
        const openRuns = Number(runs[0]?.n || 0);
        const openFnf = Number(fnfs[0]?.n || 0);
        const openRev = Number(revs[0]?.n || 0);
        const total = openRuns + openFnf + openRev;
        if (openRuns > 0 || openFnf > 0) {
          blockers.push({
            moduleKey: key,
            severity: 'blocking',
            count: openRuns + openFnf,
            message: `${openRuns} unpublished pay run(s) and ${openFnf} draft F&F settlement(s) are still open. Publish or close them before disabling Payroll Engine.`,
          });
        } else if (total > 0) {
          warnings.push({
            moduleKey: key,
            severity: 'warning',
            count: total,
            message: `${openRev} pending compensation revision(s) exist. Salary history will remain preserved read-only.`,
          });
        }
      } else if (key === 'MOD_EXPENSES_LOANS') {
        const exp = await q("SELECT COUNT(*) AS n FROM expense_claims WHERE company_id=? AND status IN ('Pending','L1 Approved','Manager Approved')", [companyId]).catch(() => [{ n: 0 }]);
        const ln = await q("SELECT COUNT(*) AS n FROM employee_loans WHERE company_id=? AND status='Active' AND remaining_balance>0", [companyId]).catch(() => [{ n: 0 }]);
        const count = Number(exp[0]?.n || 0) + Number(ln[0]?.n || 0);
        if (count > 0) {
          warnings.push({
            moduleKey: key,
            severity: 'warning',
            count,
            message: `${Number(exp[0]?.n || 0)} pending expense claim(s) and ${Number(ln[0]?.n || 0)} active loan(s) with open EMIs will pause.`,
          });
        }
      } else if (key === 'MOD_ASSETS') {
        const rows = await q("SELECT COUNT(*) AS n FROM company_assets WHERE company_id=? AND status='Assigned'", [companyId]).catch(() => [{ n: 0 }]);
        const count = Number(rows[0]?.n || 0);
        if (count > 0) {
          warnings.push({
            moduleKey: key,
            severity: 'warning',
            count,
            message: `${count} asset(s) are currently marked Assigned; historical custody records remain intact.`,
          });
        }
      } else if (key === 'INT_HRIS_SYNC' || key === 'INT_PAYROLL_CONNECTOR') {
        const rows = await q(
          "SELECT COUNT(*) AS n FROM integration_sync_runs WHERE (company_id=? OR tenant_id=?) AND status='RUNNING'",
          [companyId, currentState.tenantId || companyId]
        ).catch(() => [{ n: 0 }]);
        const running = Number(rows[0]?.n || 0);
        if (running > 0) {
          blockers.push({
            moduleKey: key,
            severity: 'blocking',
            count: running,
            message: `${running} active integration sync run(s) are currently RUNNING. Wait for completion before disabling ${mod.title}.`,
          });
        }
      }
    }

    if (willReEnable && (key === 'MOD_PAYROLL' || key === 'MOD_LEAVE')) {
      cutoverRequired.push({
        moduleKey: key,
        title: mod.title,
        defaultEffectiveFrom: new Date().toISOString().slice(0, 10),
        message: `Provide an effective cutover date to resume ${mod.title} cleanly without retroactive drift.`,
      });
    }
  }

  return {
    ok: blockers.length === 0,
    blockers,
    warnings,
    cutoverRequired,
  };
}
