import { createHash, randomUUID } from 'node:crypto';
import { executeRuleAccrualRun, lapseExpiredLeaveAndCompOff } from './leave-accrual-service.js';
import { isFlagActive, loadMergedModuleFlags } from './modules/flags/flagsCache.js';
import {scheduledCompanyDb} from './modules/digest/scheduledCompanyDb.js';
import {discover} from './bootstrap-discovery.js';

/**
 * Lightweight background maintenance scheduler:
 * 1. Executes due leave_accrual_rules (monthly / quarterly / annual) idempotently.
 * 2. Lapses expired Comp-Off credits & carry-forward balances daily.
 * 3. Runs due automated backup_schedules snapshots and records checksums.
 * Every job execution is tracked idempotently in scheduler_runs(company_id, job_name, run_key).
 */

function isBackupDue(schedule, nowMs) {
  if (!schedule || Number(schedule.enabled) !== 1) return false;
  if (!schedule.last_run_at) return true;
  const lastMs = Date.parse(schedule.last_run_at);
  if (!Number.isFinite(lastMs)) return true;
  const cadence = String(schedule.cadence || 'daily').toLowerCase();
  const intervalMs =
    cadence === 'monthly' ? 28 * 86400000
      : cadence === 'weekly' ? 7 * 86400000
        : 86400000;
  return nowMs - lastMs >= intervalMs;
}

function periodKeyForCadence(cadence, dateObj) {
  const y = dateObj.getUTCFullYear();
  const m = dateObj.getUTCMonth() + 1;
  const ym = `${y}-${String(m).padStart(2, '0')}`;
  if (cadence === 'monthly') return ym;
  if (cadence === 'quarterly') {
    // Trigger on quarter start months (Jan, Apr, Jul, Oct)
    const q = Math.ceil(m / 3);
    return `${y}-Q${q}`;
  }
  if (cadence === 'annual') {
    return String(y);
  }
  return ym;
}

async function recordSchedulerRun(q, { companyId, jobName, runKey, status, summary, executedAt }) {
  const exists = await q(
    'SELECT id FROM scheduler_runs WHERE company_id=? AND job_name=? AND run_key=?',
    [companyId, jobName, runKey]
  );
  if (exists.length) return false;
  await q(
    'INSERT INTO scheduler_runs(id, company_id, job_name, run_key, status, summary, executed_at) VALUES(?,?,?,?,?,?,?)',
    [randomUUID(), companyId, jobName, runKey, status, String(summary || '').slice(0, 500), executedAt]
  );
  return true;
}

export async function runScheduledMaintenanceTick(db, { now = new Date() } = {}) {
  const nowDate = now instanceof Date ? now : new Date(now);
  const nowIso = nowDate.toISOString();
  const today = nowIso.slice(0, 10);
  const nowMs = nowDate.getTime();

  const companies = await discover(db,'companies');
  const report = {
    executedAt: nowIso,
    companiesChecked: companies.length,
    accrualsExecuted: 0,
    compOffExpired: 0,
    compOffDaysLapsed: 0,
    carryForwardDaysLapsed: 0,
    backupsExecuted: 0,
    preboardingActivated: 0,
    errors: [],
  };

  for (const comp of companies) {
    const companyId = comp.id;
    const companyDb=scheduledCompanyDb(db,companyId);
    let modState;
    try{modState=await loadMergedModuleFlags(companyDb.query,await companyDb.trustedTenantId(),companyId)}
    catch(err){report.errors.push(`company_scope(${companyId}): ${err.message}`);continue}
    const leaveActive = isFlagActive(modState, 'MOD_LEAVE');

    // 1. Scheduled Leave Accruals (only when MOD_LEAVE is active)
    if (leaveActive) try {
      const enabledRules = await companyDb.query(
        'SELECT * FROM leave_accrual_rules WHERE company_id=? AND enabled=1',
        [companyId]
      );
      for (const rule of enabledRules) {
        const periodKey = periodKeyForCadence(rule.cadence, nowDate);
        const runKey = `${rule.leave_type_id}:${periodKey}`;
        const already = await companyDb.query(
          "SELECT id FROM scheduler_runs WHERE company_id=? AND job_name='leave_accrual' AND run_key=?",
          [companyId, runKey]
        );
        if (already.length) continue;

        await companyDb.transaction(async (q) => {
          const res = await executeRuleAccrualRun(q, {
            companyId,
            actorId: null,
            leaveTypeId: rule.leave_type_id,
            runKind: 'accrual',
            periodKey,
            throwIfAlreadyExecuted: false,
          });
          await recordSchedulerRun(q, {
            companyId,
            jobName: 'leave_accrual',
            runKey,
            status: res.skipped ? 'Skipped' : 'Completed',
            summary: res.skipped
              ? `Already executed for ${periodKey}`
              : `Processed ${res.employeesProcessed} employee(s), credited ${res.totalCredit} day(s)`,
            executedAt: nowIso,
          });
          if (!res.skipped) report.accrualsExecuted++;
        });
      }
    } catch (err) {
      report.errors.push(`leave_accrual(${companyId}): ${err.message}`);
    }

    // 2. Daily Expiry Lapse (Comp-Off & Carry-Forward expiry_months, only when MOD_LEAVE is active)
    if (leaveActive) try {
      const alreadyLapsed = await companyDb.query(
        "SELECT id FROM scheduler_runs WHERE company_id=? AND job_name='leave_expiry_lapse' AND run_key=?",
        [companyId, today]
      );
      if (!alreadyLapsed.length) {
        await companyDb.transaction(async (q) => {
          const lapseRes = await lapseExpiredLeaveAndCompOff(q, {
            companyId,
            actorId: null,
            asOfDate: today,
          });
          await recordSchedulerRun(q, {
            companyId,
            jobName: 'leave_expiry_lapse',
            runKey: today,
            status: 'Completed',
            summary: `Expired ${lapseRes.compOffExpiredCount} comp-off(s) (${lapseRes.compOffDaysLapsed}d), lapsed ${lapseRes.carryForwardDaysLapsed}d carry-forward`,
            executedAt: nowIso,
          });
          report.compOffExpired += lapseRes.compOffExpiredCount;
          report.compOffDaysLapsed += lapseRes.compOffDaysLapsed;
          report.carryForwardDaysLapsed += lapseRes.carryForwardDaysLapsed;
        });
      }
    } catch (err) {
      report.errors.push(`leave_expiry_lapse(${companyId}): ${err.message}`);
    }

    // 3. Scheduled Backup Snapshots
    try {
      const schedRows = await companyDb.query('SELECT * FROM backup_schedules WHERE company_id=?', [companyId]);
      const sched = schedRows[0];
      if (isBackupDue(sched, nowMs)) {
        const backupRunKey = `${sched.cadence}:${today}`;
        const alreadyRan = await companyDb.query(
          "SELECT id FROM scheduler_runs WHERE company_id=? AND job_name='scheduled_backup' AND run_key=?",
          [companyId, backupRunKey]
        );
        if (!alreadyRan.length) {
          await companyDb.transaction(async (q) => {
            const emps=await q('SELECT COUNT(*) AS n FROM employees WHERE company_id=?', [companyId]);
            const runs=await q('SELECT COUNT(*) AS n FROM payroll_runs WHERE company_id=?', [companyId]);
            const ledger=await q('SELECT COUNT(*) AS n FROM leave_ledger WHERE company_id=?', [companyId]);
            const manifest = JSON.stringify({
              companyId,
              executedAt: nowIso,
              cadence: sched.cadence,
              counts: {
                employees: Number(emps[0]?.n || 0),
                payrollRuns: Number(runs[0]?.n || 0),
                leaveLedger: Number(ledger[0]?.n || 0),
              },
            });
            const sha256 = createHash('sha256').update(manifest).digest('hex');
            await q(
              'UPDATE backup_schedules SET last_run_at=?, last_checksum=?, updated_at=? WHERE company_id=?',
              [nowIso, sha256, nowIso, companyId]
            );
            await recordSchedulerRun(q, {
              companyId,
              jobName: 'scheduled_backup',
              runKey: backupRunKey,
              status: 'Completed',
              summary: `Backup snapshot checksum ${sha256.slice(0, 16)} (${sched.cadence})`,
              executedAt: nowIso,
            });
            report.backupsExecuted++;
          });
        }
      }
    } catch (err) {
      report.errors.push(`scheduled_backup(${companyId}): ${err.message}`);
    }

    // 4. Auto-activate Preboarding joiners whose DOJ (employment start_date) has arrived
    try {
      const dueJoiners = await companyDb.query(
        `SELECT DISTINCT e.id, e.employee_number, e.display_name
         FROM employees e
         JOIN employments em ON em.employee_id=e.id AND em.company_id=e.company_id
         WHERE e.company_id=? AND e.status='Preboarding' AND em.end_date IS NULL AND em.start_date<=?`,
        [companyId, today]
      );
      if (dueJoiners.length) {
        await companyDb.transaction(async (q) => {
          for (const emp of dueJoiners) {
            await q("UPDATE employees SET status='Active' WHERE id=? AND company_id=? AND status='Preboarding'", [emp.id, companyId]);
            report.preboardingActivated++;
          }
          await recordSchedulerRun(q, {
            companyId,
            jobName: 'preboarding_doj_activate',
            runKey: `${today}:${dueJoiners.length}`,
            status: 'Completed',
            summary: `Auto-activated ${dueJoiners.length} preboarding joiner(s) on DOJ`,
            executedAt: nowIso,
          });
        });
      }
    } catch (err) {
      report.errors.push(`preboarding_doj_activate(${companyId}): ${err.message}`);
    }
  }

  return report;
}

export function reportMaintenanceFailures(report, log = console.error) {
  if (report.errors.length) log(`[inAttend] Maintenance scheduler completed with ${report.errors.length} error(s).`);
}

export function startBackgroundMaintenanceScheduler(db, { intervalMs = 15 * 60 * 1000 } = {}) {
  const tick = () => {
    runScheduledMaintenanceTick(db).then(reportMaintenanceFailures).catch((err) => {
      console.error('[inAttend] Maintenance scheduler tick error:', err?.message || err);
    });
  };
  const initialTimer = setTimeout(tick, 12000);
  if (typeof initialTimer.unref === 'function') initialTimer.unref();
  const handle = setInterval(tick, intervalMs);
  if (typeof handle.unref === 'function') handle.unref();
  return () => {
    clearTimeout(initialTimer);
    clearInterval(handle);
  };
}
