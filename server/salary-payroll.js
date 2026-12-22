import {queuedRevisions, validateRevisionSlips} from './modules/payroll/revisionQueue.js';
import {recordOverride} from './modules/payroll/overrideAudit.js';
import {snapshotRows, payoutRows} from './modules/payroll/payout.js';
import {bankExportAmount} from './modules/payroll/statutoryExportAmounts.js';
import {arrearsByEmployee} from './approved-arrears.js';
import {requestScopedDb} from './db-scoped-view.js';
import {loadPayrollStateRules,welfareForSite} from './payroll-state-rules.js';
import {neutralizeCsvCell as csvCell} from '../shared/imports/csvUtils.js';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { triggerTransactionalEvent } from './analytics-alerts.js';
import {
  ensureDefaultPtSlabs,
  normalizeStateCode,
  resolveProfessionalTax,
  isLwfApplicableMonth,
  fyContextForPeriod,
  computeAnnualTaxWithProofs,
} from './statutory-helpers.js';

import { round2Exact, round0Exact, addExact, subExact, mulExact, divExact, productDivExact, decimalToNumberExact, percentOfExact, ceilPercentOfExact } from '../shared/finance/exactDecimal.js';
import { netPayVariance } from './modules/payroll/payrollVariance.js';
const fail = (message, status) => Object.assign(new Error(message), { status });
const text = (min, max) => z.string().trim().min(min).max(max);
const optText = max => z.string().trim().max(max).optional().or(z.literal('').transform(() => undefined));
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const periodRe = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);
const round2 = round2Exact;
const round0 = round0Exact;



export function maskAccount(acc) {
  const s = String(acc || '').trim();
  if (!s) return '';
  if (s.length <= 4) return '••••';
  return '•'.repeat(Math.max(4, s.length - 4)) + s.slice(-4);
}

function dayBefore(ymd) {
  const d = new Date(ymd + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}

function safeJson(str, fallback) {
  try {
    return str ? JSON.parse(str) : fallback;
  } catch {
    return fallback;
  }
}

export const DEFAULT_COMPONENTS = [
  { code: 'BASIC', name: 'Basic Salary', category: 'earning', calc_type: 'percent_of_ctc', default_value: 40, taxable: 1, prorate_on_lop: 1, is_statutory: 0, display_order: 10 },
  { code: 'HRA', name: 'House Rent Allowance (HRA)', category: 'earning', calc_type: 'percent_of_basic', default_value: 50, taxable: 1, prorate_on_lop: 1, is_statutory: 0, display_order: 20 },
  { code: 'CONV', name: 'Conveyance & Commute Allowance', category: 'earning', calc_type: 'fixed', default_value: 1600, taxable: 1, prorate_on_lop: 1, is_statutory: 0, display_order: 30 },
  { code: 'MED', name: 'Medical & Wellness Allowance', category: 'earning', calc_type: 'fixed', default_value: 1250, taxable: 1, prorate_on_lop: 1, is_statutory: 0, display_order: 40 },
  { code: 'SPL', name: 'Special Allowance', category: 'earning', calc_type: 'balance', default_value: 0, taxable: 1, prorate_on_lop: 1, is_statutory: 0, display_order: 50 },
  { code: 'PF_EE', name: 'Provident Fund (Employee 12%)', category: 'deduction', calc_type: 'statutory', default_value: 12, taxable: 0, prorate_on_lop: 1, is_statutory: 1, display_order: 60 },
  { code: 'ESI_EE', name: 'ESI Contribution (Employee 0.75%)', category: 'deduction', calc_type: 'statutory', default_value: 0.75, taxable: 0, prorate_on_lop: 1, is_statutory: 1, display_order: 70 },
  { code: 'PT', name: 'Professional Tax', category: 'deduction', calc_type: 'statutory', default_value: 200, taxable: 0, prorate_on_lop: 0, is_statutory: 1, display_order: 80 },
  { code: 'TDS', name: 'Income Tax (TDS)', category: 'deduction', calc_type: 'statutory', default_value: 0, taxable: 0, prorate_on_lop: 0, is_statutory: 1, display_order: 90 },
  { code: 'PF_ER', name: 'Employer Provident Fund (12%)', category: 'employer_contribution', calc_type: 'statutory', default_value: 12, taxable: 0, prorate_on_lop: 1, is_statutory: 1, display_order: 100 },
  { code: 'ESI_ER', name: 'Employer ESI (3.25%)', category: 'employer_contribution', calc_type: 'statutory', default_value: 3.25, taxable: 0, prorate_on_lop: 1, is_statutory: 1, display_order: 110 },
];

export const DEFAULT_TEMPLATE_COMPONENTS = [
  { code: 'BASIC', name: 'Basic Salary', calcType: 'percent_of_ctc', value: 40, prorateOnLop: true },
  { code: 'HRA', name: 'House Rent Allowance (HRA)', calcType: 'percent_of_basic', value: 50, prorateOnLop: true },
  { code: 'CONV', name: 'Conveyance & Commute Allowance', calcType: 'fixed', value: 1600, prorateOnLop: true },
  { code: 'MED', name: 'Medical & Wellness Allowance', calcType: 'fixed', value: 1250, prorateOnLop: true },
  { code: 'SPL', name: 'Special Allowance', calcType: 'balance', value: 0, prorateOnLop: true },
];

// Progressive annual income tax estimate (FY 2025-26 India New & Old regimes) -> monthly TDS.
export function estimateMonthlyTds(annualTaxableGross, regime = 'new', annualPfEmployee = 0) {
  const gross = Math.max(0, decimalToNumberExact(annualTaxableGross ?? 0));
  if (gross <= 0) return 0;
  let taxable = 0;
  let tax = 0;
  if (regime === 'old') {
    const stdDed = 50000;
    const sec80c = Math.min(150000, Math.max(0, decimalToNumberExact(annualPfEmployee ?? 0)));
    taxable = Math.max(0, subExact(subExact(gross, stdDed), sec80c));
    if (taxable <= 500000) return 0; // Section 87A rebate
    if (taxable > 1000000) tax = addExact([tax, percentOfExact(subExact(taxable, 1000000), 30, 4)], 4);
    if (taxable > 500000) tax = addExact([tax, percentOfExact(subExact(Math.min(taxable, 1000000), 500000), 20, 4)], 4);
    if (taxable > 250000) tax = addExact([tax, percentOfExact(subExact(Math.min(taxable, 500000), 250000), 5, 4)], 4);
  } else {
    // New Regime with ₹75,000 standard deduction and rebate up to ₹12,00,000 taxable income
    const stdDed = 75000;
    taxable = Math.max(0, subExact(gross, stdDed));
    if (taxable <= 1200000) return 0;
    if (taxable > 2400000) tax = addExact([tax, percentOfExact(subExact(taxable, 2400000), 30, 4)], 4);
    if (taxable > 2000000) tax = addExact([tax, percentOfExact(subExact(Math.min(taxable, 2400000), 2000000), 25, 4)], 4);
    if (taxable > 1600000) tax = addExact([tax, percentOfExact(subExact(Math.min(taxable, 2000000), 1600000), 20, 4)], 4);
    if (taxable > 1200000) tax = addExact([tax, percentOfExact(subExact(Math.min(taxable, 1600000), 1200000), 15, 4)], 4);
    if (taxable > 800000) tax = addExact([tax, percentOfExact(subExact(Math.min(taxable, 1200000), 800000), 10, 4)], 4);
    if (taxable > 400000) tax = addExact([tax, percentOfExact(subExact(Math.min(taxable, 800000), 400000), 5, 4)], 4);
  }
  return productDivExact([tax, '1.04'], 12, 0); // 4% cess; round only the monthly result.
}

export const PF_BASIS_VALUES = ['full_basic', 'statutory_ceiling', 'employee_specific'];

/**
 * Resolves effective Provident Fund calculation rule combining company policy and employee preference.
 * Modes:
 *  - full_basic: 12% on actual earned Basic salary (uncapped)
 *  - statutory_ceiling: 12% restricted to EPF statutory wage ceiling (default ₹15,000/month)
 *  - employee_specific: respects each employee's chosen pfBasis ('full_basic' | 'statutory_ceiling' | legacy pfCapped)
 */
export function resolveEffectivePf({
  companyBasis = 'statutory_ceiling',
  companyCeiling = 15000,
  pfEnabled = true,
  pfBasis = 'inherit',
  pfCapped = true,
  templateCeiling = 15000,
} = {}) {
  const ceiling = Math.max(1000, decimalToNumberExact(companyCeiling || templateCeiling || 15000) || 15000);
  if (!pfEnabled) {
    return { enabled: false, capped: false, ceiling, basisUsed: 'exempt', label: 'PF Exempt', companyBasis };
  }
  const ceilingText = `₹${ceiling.toLocaleString('en-IN')}`;
  if (companyBasis === 'full_basic') {
    return { enabled: true, capped: false, ceiling, basisUsed: 'full_basic', label: 'Full Basic', companyBasis };
  }
  if (companyBasis === 'statutory_ceiling') {
    return { enabled: true, capped: true, ceiling, basisUsed: 'statutory_ceiling', label: `Statutory Cap ${ceilingText}`, companyBasis };
  }
  // Employee-specific mode
  const empCapped = pfBasis === 'full_basic' ? false : pfBasis === 'statutory_ceiling' ? true : Boolean(pfCapped);
  return {
    enabled: true,
    capped: empCapped,
    ceiling,
    basisUsed: empCapped ? 'statutory_ceiling' : 'full_basic',
    label: empCapped ? `Statutory Cap ${ceilingText}` : 'Full Basic',
    companyBasis: 'employee_specific',
  };
}

/**
 * Pure compensation structure breakdown calculator.
 * Given an annual CTC, template component rules, and statutory flags, returns exact monthly
 * Earnings, Deductions, Employer Contributions, Gross Salary, and Estimated Monthly Net Pay.
 */
export function computeStructureBreakdown({
  annualCtc,
  components = DEFAULT_TEMPLATE_COMPONENTS,
  pfEnabled = true,
  pfCapped = true,
  pfBasis = 'inherit',
  pfWageCeiling = 15000,
  companyPfBasis = 'employee_specific',
  companyPfWageCeiling = null,
  esiEnabled = true,
  ptEnabled = true,
  taxRegime = 'new',
  monthlyTdsOverride = null,
  statutoryMode = 'full',
}) {
  const ctcAnnual = Math.max(0, decimalToNumberExact(annualCtc ?? 0));
  const monthlyCtc = divExact(ctcAnnual, 12, 2);
  const fullStatutory = statutoryMode === 'full';
  const rules = Array.isArray(components) && components.length ? components : DEFAULT_TEMPLATE_COMPONENTS;

  // Pass 1: resolve percent_of_ctc items (starting with BASIC so percent_of_basic can reference it)
  const resolved = [];
  let basicMonthly = 0;
  for (const r of rules) {
    if (r.calcType === 'percent_of_ctc') {
      const amount = percentOfExact(monthlyCtc, r.value ?? 0, 0);
      if (String(r.code).toUpperCase() === 'BASIC') basicMonthly = amount;
      resolved.push({
        code: r.code,
        name: r.name,
        calcType: r.calcType,
        value: decimalToNumberExact(r.value ?? 0),
        prorateOnLop: r.prorateOnLop !== false,
        monthlyAmount: amount,
      });
    }
  }
  if (!basicMonthly) {
    basicMonthly = percentOfExact(monthlyCtc, 40, 0);
  }

  // Pass 2: percent_of_basic and fixed items
  for (const r of rules) {
    if (r.calcType === 'percent_of_basic') {
      const amount = percentOfExact(basicMonthly, r.value ?? 0, 0);
      resolved.push({
        code: r.code,
        name: r.name,
        calcType: r.calcType,
        value: decimalToNumberExact(r.value ?? 0),
        prorateOnLop: r.prorateOnLop !== false,
        monthlyAmount: amount,
      });
    } else if (r.calcType === 'fixed') {
      const amount = round0(r.value ?? 0);
      resolved.push({
        code: r.code,
        name: r.name,
        calcType: r.calcType,
        value: decimalToNumberExact(r.value ?? 0),
        prorateOnLop: r.prorateOnLop !== false,
        monthlyAmount: amount,
      });
    }
  }

  // Employer PF / ESI estimates that come out of CTC budget
  const pfRule = resolveEffectivePf({
    companyBasis: companyPfBasis,
    companyCeiling: companyPfWageCeiling ?? pfWageCeiling,
    pfEnabled,
    pfBasis,
    pfCapped,
    templateCeiling: pfWageCeiling,
  });
  const pfWage = pfRule.capped ? Math.min(basicMonthly, pfRule.ceiling) : basicMonthly;
  const employerPf = fullStatutory && pfRule.enabled ? percentOfExact(pfWage, 12, 0) : 0;
  const fixedBeforeBalance = resolved.reduce((s, x) => addExact([s, x.monthlyAmount]), 0);
  const tentativeGross = Math.max(fixedBeforeBalance, round0(subExact(monthlyCtc, employerPf)));
  const esiApplies = fullStatutory && esiEnabled && tentativeGross <= 21000;
  const employerEsi = esiApplies ? percentOfExact(tentativeGross, 3.25, 0) : 0;

  // Pass 3: balance item (e.g., Special Allowance) absorbs remaining CTC after fixed earnings & employer statutory
  const balanceRule = rules.find(r => r.calcType === 'balance');
  if (balanceRule) {
    const remaining = Math.max(0, round0(subExact(subExact(subExact(monthlyCtc, fixedBeforeBalance), employerPf), employerEsi)));
    resolved.push({
      code: balanceRule.code,
      name: balanceRule.name,
      calcType: 'balance',
      value: 0,
      prorateOnLop: balanceRule.prorateOnLop !== false,
      monthlyAmount: remaining,
    });
  }

  const monthlyGross = addExact(resolved.map(x => x.monthlyAmount));

  // Employee deductions
  const deductions = [];
  const empPf = fullStatutory && pfRule.enabled ? percentOfExact(pfWage, 12, 0) : 0;
  if (empPf > 0) deductions.push({ code: 'PF_EE', name: `Provident Fund (12% · ${pfRule.label})`, amount: empPf, statutory: true });

  const empEsi = fullStatutory && esiEnabled && monthlyGross <= 21000 ? ceilPercentOfExact(monthlyGross, 0.75, 0) : 0;
  if (empEsi > 0) deductions.push({ code: 'ESI_EE', name: 'ESI Contribution (0.75%)', amount: empEsi, statutory: true });

  const pt = fullStatutory && ptEnabled && monthlyGross >= 15000 ? 200 : 0;
  if (pt > 0) deductions.push({ code: 'PT', name: 'Professional Tax', amount: pt, statutory: true });

  const tds =
    monthlyTdsOverride !== null && monthlyTdsOverride !== undefined && monthlyTdsOverride !== ''
      ? Math.max(0, round0(monthlyTdsOverride))
      : fullStatutory
        ? estimateMonthlyTds(mulExact(monthlyGross, 12), taxRegime, mulExact(empPf, 12))
        : 0;
  if (tds > 0) deductions.push({ code: 'TDS', name: `Income Tax (TDS · ${taxRegime === 'old' ? 'Old' : 'New'} Regime)`, amount: tds, statutory: true });

  const employerContributions = [];
  if (employerPf > 0) employerContributions.push({ code: 'PF_ER', name: `Employer PF (12% · ${pfRule.label})`, amount: employerPf });
  const finalEmployerEsi = fullStatutory && esiEnabled && monthlyGross <= 21000 ? ceilPercentOfExact(monthlyGross, 3.25, 0) : 0;
  if (finalEmployerEsi > 0) employerContributions.push({ code: 'ESI_ER', name: 'Employer ESI (3.25%)', amount: finalEmployerEsi });

  const totalDeductions = addExact(deductions.map(x => x.amount));
  const totalEmployerContrib = addExact(employerContributions.map(x => x.amount));
  const estimatedNetPay = Math.max(0, subExact(monthlyGross, totalDeductions));

  return {
    annualCtc: round2(ctcAnnual),
    monthlyCtc,
    monthlyGross,
    basicMonthly,
    pfPolicyApplied: pfRule,
    earnings: resolved,
    deductions,
    employerContributions,
    totalDeductions,
    totalEmployerContrib,
    estimatedNetPay,
  };
}

/**
 * Computes a single monthly payslip from an employee's salary structure,
 * attendance payable metrics, tiered overtime, approved tax proofs, state PT slabs,
 * LWF configuration, and optional one-time pay-run overrides.
 */
export function computePayslipValues({
  structure,
  period = null,
  calendarDays,
  unpaidLeaveDays = 0,
  confirmedAbsenceDays = 0,
  approvedOvertimeMinutes = 0,
  overtimeTiers = null,
  arrearsDays = 0,
  arrearsOvertimeMinutes = 0,
  encashmentDays = 0,
  bonusAmount = 0,
  reimbursementAmount = 0,
  otherDeductionAmount = 0,
  loanEmiAmount = 0,
  shiftAllowancePay = 0,
  shiftAllowanceDays = 0,
  shiftAllowanceLabel = 'Shift / Night Allowance',
  retroArrearsAmount = 0,
  retroPfDelta = 0,
  retroTdsDelta = 0,
  retroArrearsPeriods = '',
  statutoryMode = 'full',
  companyPfBasis = 'employee_specific',
  companyPfWageCeiling = 15000,
  approvedTaxDeclaration = null,
  ytdTaxableEarnings = 0,
  ytdTdsPaid = 0,
  ytdMonthsPaid = 0,
  remainingMonthsInFy = 12,
  fyLabel = '',
  ptSlabs = null,
  employeeStateCode = null,
  ptCategory = null,
  lwfConfig = null,
}) {
  const calDays = Math.max(1, Number(calendarDays) || 30);
  const lopDays = Math.min(calDays, Math.max(0, addExact([unpaidLeaveDays, confirmedAbsenceDays])));
  const basePaidDays = Math.max(0, subExact(calDays, lopDays));
  const payableDays = Math.max(0, addExact([basePaidDays, arrearsDays ?? 0]));
  const fullStatutory = statutoryMode === 'full';
  const monthNum = period && /^\d{4}-\d{2}$/.test(String(period)) ? Number(String(period).slice(5, 7)) : null;

  const fixedComponents = safeJson(structure.components_json, []);
  const earnings = [];
  let earnedBasic = 0;
  let fixedBasic = 0;

  for (const c of fixedComponents) {
    const fixedAmt = round0(c.monthlyAmount ?? 0);
    const earnedAmt = c.prorateOnLop !== false ? productDivExact([fixedAmt, basePaidDays], calDays, 0) : fixedAmt;
    if (String(c.code).toUpperCase() === 'BASIC') {
      fixedBasic = fixedAmt;
      earnedBasic = earnedAmt;
    }
    earnings.push({
      code: c.code,
      name: c.name,
      fixedAmount: fixedAmt,
      amount: earnedAmt,
    });
  }

  const fixedGross = addExact(fixedComponents.map(c => c.monthlyAmount ?? 0)) || decimalToNumberExact(structure.monthly_gross ?? 0);
  if (!fixedBasic) fixedBasic = percentOfExact(fixedGross, 40, 0);
  if (!earnedBasic) earnedBasic = productDivExact([fixedBasic, basePaidDays], calDays, 0);

  const grossEarnings = addExact(earnings.map(x => x.amount));

  // Variable / attendance-driven earnings: tiered overtime multipliers
  const defaultOtMultiplier = Number(structure.ot_multiplier) || 1.5;
  const hourlyRate = divExact(fixedGross, calDays * 8, 6);
  const otBreakdown = [];
  let overtimePay = 0;
  let totalOvertimeMinutes = 0;

  const validTiers = Array.isArray(overtimeTiers)
    ? overtimeTiers
        .map((t) => ({
          multiplier: round2(Number(t.multiplier) || defaultOtMultiplier),
          minutes: Math.max(0, Math.round(Number(t.minutes) || 0)),
          entryCount: Number(t.entryCount || t.count || 1),
        }))
        .filter((t) => t.minutes > 0)
        .sort((a, b) => a.multiplier - b.multiplier)
    : [];

  if (validTiers.length > 0) {
    for (const tier of validTiers) {
      const hours = divExact(tier.minutes, 60, 2);
      const tierAmt = productDivExact([tier.minutes, fixedGross, tier.multiplier], calDays * 8 * 60, 0);
      totalOvertimeMinutes += tier.minutes;
      overtimePay = addExact([overtimePay, tierAmt]);
      const multKey = String(tier.multiplier).replace(/\.0+$/, '').replace('.', '_');
      otBreakdown.push({
        code: `OT_${multKey}X`,
        multiplier: tier.multiplier,
        minutes: tier.minutes,
        hours,
        hourlyRate: round2(hourlyRate),
        amount: tierAmt,
        entryCount: tier.entryCount,
      });
      if (tierAmt > 0) {
        earnings.push({
          code: `OT_${multKey}X`,
          name: `Overtime (${hours} hrs @ ${tier.multiplier}×)`,
          fixedAmount: 0,
          amount: tierAmt,
        });
      }
    }
  } else {
    totalOvertimeMinutes = Math.max(0, Math.round(Number(approvedOvertimeMinutes) || 0));
    overtimePay = totalOvertimeMinutes > 0 ? productDivExact([totalOvertimeMinutes, fixedGross, defaultOtMultiplier], calDays * 8 * 60, 0) : 0;
    if (overtimePay > 0) {
      const hours = divExact(totalOvertimeMinutes, 60, 2);
      otBreakdown.push({
        code: 'OT_PAY',
        multiplier: defaultOtMultiplier,
        minutes: totalOvertimeMinutes,
        hours,
        hourlyRate: round2(hourlyRate),
        amount: overtimePay,
        entryCount: 1,
      });
      earnings.push({
        code: 'OT_PAY',
        name: `Approved Overtime (${hours} hrs @ ${defaultOtMultiplier}×)`,
        fixedAmount: 0,
        amount: overtimePay,
      });
    }
  }

  const arrearsPay = Number(arrearsDays) !== 0 ? productDivExact([arrearsDays, fixedGross], calDays, 0) : 0;
  if (Number(arrearsDays) !== 0) {
    earnings.push({
      code: 'ARREARS',
      name: `Attendance Arrears (${arrearsDays} day${Math.abs(arrearsDays) === 1 ? '' : 's'})`,
      fixedAmount: 0,
      amount: arrearsPay,
    });
  }

  // Price signed corrections at the target period rate, outside current OT tiers.
  const minutes = Number(arrearsOvertimeMinutes);
  const overtimeArrears = minutes ? productDivExact([minutes, fixedGross, defaultOtMultiplier], calDays * 8 * 60, 0) : 0;
  if (minutes) {
    earnings.push({
      code: 'OT_ARREARS', minutes, fixedAmount: 0, amount: overtimeArrears,
      name: `Overtime arrears (${minutes} min @ ${defaultOtMultiplier}×)`,
    });
  }

  const encashmentPay = encashmentDays > 0 ? productDivExact([encashmentDays, fixedBasic], 30, 0) : 0;
  if (encashmentPay > 0) {
    earnings.push({
      code: 'ENCASH',
      name: `Leave Encashment (${encashmentDays} day${encashmentDays === 1 ? '' : 's'})`,
      fixedAmount: 0,
      amount: encashmentPay,
    });
  }

  const shiftAlw = Math.max(0, round0(shiftAllowancePay));
  if (shiftAlw > 0) {
    const shLabel = shiftAllowanceLabel || 'Shift / Night Allowance';
    const shDaysText = shiftAllowanceDays > 0 ? ` (${shiftAllowanceDays} shift${shiftAllowanceDays === 1 ? '' : 's'})` : '';
    earnings.push({ code: 'SHFT_ALW', name: `${shLabel}${shDaysText}`, fixedAmount: 0, amount: shiftAlw });
  }

  const bonus = Math.max(0, round0(bonusAmount));
  if (bonus > 0) {
    earnings.push({ code: 'BONUS', name: 'Performance Bonus / Incentive', fixedAmount: 0, amount: bonus });
  }

  const retroArrears = round0(retroArrearsAmount);
  if (retroArrears !== 0) {
    const pNote = retroArrearsPeriods ? ` (${retroArrearsPeriods})` : '';
    earnings.push({ code: 'RETRO_ARREARS', name: `Retroactive Salary Arrears${pNote}`, fixedAmount: 0, amount: retroArrears });
  }

  const reimb = Math.max(0, round0(reimbursementAmount));
  if (reimb > 0) {
    earnings.push({ code: 'REIMB', name: 'Expense Reimbursement', fixedAmount: 0, amount: reimb });
  }

  const totalEarnings = addExact(earnings.map(x => x.amount));

  // Statutory & custom deductions
  const deductions = [];
  const employerContributions = [];
  const pfEnabled = Number(structure.pf_enabled) === 1;
  const pfCapped = Number(structure.pf_capped) === 1;
  const pfBasis = structure.pf_basis || 'inherit';
  const esiEnabled = Number(structure.esi_enabled) === 1;
  const ptEnabled = Number(structure.pt_enabled) === 1;

  const pfRule = resolveEffectivePf({
    companyBasis: companyPfBasis,
    companyCeiling: companyPfWageCeiling,
    pfEnabled,
    pfBasis,
    pfCapped,
  });
  const pfWage = pfRule.capped ? Math.min(earnedBasic, pfRule.ceiling) : earnedBasic;
  const pfEe = fullStatutory && pfRule.enabled && pfWage > 0 ? percentOfExact(pfWage, 12, 0) : 0;
  const pfEr = fullStatutory && pfRule.enabled && pfWage > 0 ? percentOfExact(pfWage, 12, 0) : 0;
  if (pfEe > 0) deductions.push({ code: 'PF_EE', name: `Provident Fund (12% · ${pfRule.label})`, amount: pfEe, statutory: true });
  if (pfEr > 0) employerContributions.push({ code: 'PF_ER', name: `Employer PF (12% · ${pfRule.label})`, amount: pfEr });

  const esiBasis = subExact(totalEarnings, reimb);
  const esiEligible = fullStatutory && esiEnabled && fixedGross <= 21000 && esiBasis > 0;
  const esiEe = esiEligible ? ceilPercentOfExact(esiBasis, 0.75, 0) : 0;
  const esiEr = esiEligible ? ceilPercentOfExact(esiBasis, 3.25, 0) : 0;
  if (esiEe > 0) deductions.push({ code: 'ESI_EE', name: 'ESI Contribution (0.75%)', amount: esiEe, statutory: true });
  if (esiEr > 0) employerContributions.push({ code: 'ESI_ER', name: 'Employer ESI (3.25%)', amount: esiEr });

  // State-wise Professional Tax (PT) with month-specific slabs (e.g., Maharashtra Feb Rs 300)
  let pt = 0;
  let ptMeta = null;
  if (fullStatutory && ptEnabled) {
    ptMeta = resolveProfessionalTax(ptSlabs, {
      stateCode: employeeStateCode,
      ptCategory,
      monthlyGross: grossEarnings,
      monthNum,
    });
    pt = ptMeta.amount;
  }
  if (pt > 0) {
    const stateTag = ptMeta?.stateCode && ptMeta.stateCode !== 'DEFAULT' ? ` (${ptMeta.stateCode})` : '';
    deductions.push({ code: 'PT', name: `Professional Tax${stateTag}`, amount: pt, statutory: true });
  }

  // Labour Welfare Fund (LWF) in applicable contribution months
  if (fullStatutory && lwfConfig && grossEarnings > 0 && isLwfApplicableMonth(lwfConfig, monthNum)) {
    const lwfEe = Math.max(0, round0(lwfConfig.employee_contribution ?? 0));
    const lwfEr = Math.max(0, round0(lwfConfig.employer_contribution ?? 0));
    const st = normalizeStateCode(lwfConfig.state_code);
    if (lwfEe > 0) {
      deductions.push({ code: 'LWF_EE', name: `Labour Welfare Fund (${st})`, amount: lwfEe, statutory: true });
    }
    if (lwfEr > 0) {
      employerContributions.push({ code: 'LWF_ER', name: `Employer LWF (${st})`, amount: lwfEr });
    }
  }

  // Income Tax (TDS): integrate approved tax declarations (80C/80D/HRA/NPS/Home Loan) + YTD TDS spread over remaining FY months
  const taxableMonthlyForTds = Math.max(0, subExact(totalEarnings, reimb));
  const activeRegime = String(approvedTaxDeclaration?.regime || structure.tax_regime || 'new').toLowerCase() === 'old' ? 'old' : 'new';
  const priorMonths = Math.max(0, Math.round(Number(ytdMonthsPaid) || 0));
  const remMonths = Math.max(1, Math.min(12, Math.round(Number(remainingMonthsInFy) || 12)));
  const ytdTaxable = Math.max(0, round0(ytdTaxableEarnings ?? 0));
  const ytdTds = Math.max(0, round0(ytdTdsPaid ?? 0));

  const projectedAnnualIncome = priorMonths > 0
    ? round0(addExact([ytdTaxable, mulExact(taxableMonthlyForTds, remMonths)]))
    : round0(mulExact(taxableMonthlyForTds, 12));
  const annualTaxCalc = computeAnnualTaxWithProofs({
    annualGross: projectedAnnualIncome,
    regime: activeRegime,
    declaration: approvedTaxDeclaration,
    annualPfEmployee: mulExact(pfEe, 12),
  });
  const remainingAnnualTax = Math.max(0, subExact(annualTaxCalc.annualTax, ytdTds));
  const divisorMonths = priorMonths > 0 ? remMonths : 12;
  const computedMonthlyTds = divExact(remainingAnnualTax, divisorMonths, 0);
  const hasOverride = structure.monthly_tds_override !== null && structure.monthly_tds_override !== undefined;
  const tds = hasOverride
    ? Math.max(0, round0(structure.monthly_tds_override))
    : fullStatutory
      ? computedMonthlyTds
      : 0;

  const taxBreakdown = {
    fyLabel: fyLabel || '',
    regime: activeRegime,
    declarationId: approvedTaxDeclaration?.id || null,
    proofsApplied: Boolean(approvedTaxDeclaration),
    projectedAnnualIncome,
    standardDeduction: annualTaxCalc.standardDeduction,
    approvedDeductions: annualTaxCalc.approvedDeductions,
    taxableAnnualIncome: annualTaxCalc.taxableAnnualIncome,
    annualTaxLiability: annualTaxCalc.annualTax,
    ytdTaxableEarnings: ytdTaxable,
    ytdTdsPaid: ytdTds,
    ytdMonthsPaid: priorMonths,
    remainingMonthsInFy: divisorMonths,
    remainingTaxLiability: remainingAnnualTax,
    monthlyTdsDeducted: tds,
    overrideApplied: hasOverride,
  };

  if (tds > 0) {
    deductions.push({
      code: 'TDS',
      name: `Income Tax (TDS · ${activeRegime === 'old' ? 'Old' : 'New'} Regime${approvedTaxDeclaration ? ' · Proofs Applied' : ''})`,
      amount: tds,
      statutory: true,
    });
  }

  const retroPf = fullStatutory ? round0(retroPfDelta) : 0;
  if (retroPf !== 0) {
    deductions.push({ code: 'RETRO_PF', name: 'Retroactive PF Adjustment', amount: retroPf, statutory: true });
    employerContributions.push({ code: 'RETRO_PF_ER', name: 'Employer Retro PF Adjustment', amount: retroPf });
  }

  const retroTds = fullStatutory ? round0(retroTdsDelta) : 0;
  if (retroTds !== 0) {
    deductions.push({ code: 'RETRO_TDS', name: 'Retroactive TDS Adjustment', amount: retroTds, statutory: true });
  }

  const loanEmi = Math.max(0, round0(loanEmiAmount));
  if (loanEmi > 0) {
    deductions.push({ code: 'LOAN_EMI', name: 'Loan / Salary Advance EMI', amount: loanEmi, statutory: false });
  }

  const otherDed = Math.max(0, round0(otherDeductionAmount));
  if (otherDed > 0) {
    deductions.push({ code: 'OTHER_DED', name: 'Other Recovery / Adjustment', amount: otherDed, statutory: false });
  }

  const totalDeductions = addExact(deductions.map(x => x.amount));
  const totalEmployerContrib = addExact(employerContributions.map(x => x.amount));
  const netPay = Math.max(0, subExact(totalEarnings, totalDeductions));

  return {
    calendarDays: calDays,
    payableDays,
    lopDays,
    overtimeMinutes: totalOvertimeMinutes,
    overtimeTiers: otBreakdown,
    otBreakdown,
    taxBreakdown,
    arrearsDays: Number(arrearsDays) || 0,
    encashmentDays: Number(encashmentDays) || 0,
    annualCtc: decimalToNumberExact(structure.annual_ctc ?? 0),
    monthlyCtc: divExact(structure.annual_ctc ?? 0, 12, 2),
    earnings,
    deductions,
    employerContributions,
    bonusAmount: bonus,
    reimbursementAmount: reimb,
    otherDeductionAmount: otherDed,
    loanEmiAmount: loanEmi,
    grossEarnings,
    overtimePay,
    encashmentPay,
    arrearsPay: addExact([arrearsPay, overtimeArrears, retroArrears]),
    shiftAllowancePay: shiftAlw,
    shiftAllowanceDays: Number(shiftAllowanceDays) || 0,
    totalEarnings,
    totalDeductions,
    totalEmployerContrib,
    netPay,
  };
}

export async function ensureDefaultSalaryComponents(q, companyId) {
  const existing = await q('SELECT COUNT(*) AS n FROM salary_components WHERE company_id=?', [companyId]);
  if (Number(existing[0].n) > 0) return;
  const now = new Date().toISOString();
  for (const c of DEFAULT_COMPONENTS) {
    await q(
      `INSERT INTO salary_components(id,company_id,code,name,category,calc_type,default_value,taxable,prorate_on_lop,is_statutory,display_order,status,created_at)
       VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      [randomUUID(), companyId, c.code, c.name, c.category, c.calc_type, c.default_value, c.taxable, c.prorate_on_lop, c.is_statutory, c.display_order, 'Active', now]
    );
  }
}

async function fetchEmployeeAttendanceMetrics(q, companyId, employeeId, period, defaultOtMultiplier = 1.5) {
  const start = period + '-01';
  const next = new Date(Date.UTC(Number(period.slice(0, 4)), Number(period.slice(5, 7)), 1)).toISOString().slice(0, 10);
  const calendarDays = Math.round((Date.parse(next + 'T00:00:00Z') - Date.parse(start + 'T00:00:00Z')) / 86400000);
  const unpaidLeave = await q("SELECT COALESCE(SUM(r.leave_days),0) AS n FROM leave_requests r JOIN leave_types t ON t.id=r.leave_type_id WHERE r.company_id=? AND r.employee_id=? AND r.status='Approved' AND t.paid=0 AND r.start_date<? AND r.end_date>=?", [companyId, employeeId, next, start]);
  const absences = await q('SELECT COALESCE(SUM(COALESCE(day_fraction, 1)), 0) AS n FROM payroll_confirmed_absences WHERE company_id=? AND employee_id=? AND absence_date>=? AND absence_date<? AND revoked_at IS NULL', [companyId, employeeId, start, next]);
  const otReqRows = await q("SELECT r.shift_date, o.requested_minutes, o.pay_multiplier FROM overtime_requests o JOIN active_shift_rosters r ON r.id=o.roster_id WHERE o.company_id=? AND o.employee_id=? AND o.status='Approved' AND r.shift_date>=? AND r.shift_date<?", [companyId, employeeId, start, next]);
  const otApprovalRows = await q("SELECT work_date, approved_ot_minutes, multiplier FROM overtime_approvals WHERE company_id=? AND employee_id=? AND status='Approved' AND work_date>=? AND work_date<?", [companyId, employeeId, start, next]);
  const holidayRows = await q('SELECT holiday_date FROM leave_holidays WHERE company_id=? AND holiday_date>=? AND holiday_date<?', [companyId, start, next]);
  const encash = await q("SELECT COALESCE(SUM(days),0) AS n FROM leave_encashment_requests WHERE company_id=? AND employee_id=? AND period=? AND status='Approved'", [companyId, employeeId, period]);

  const holidayDates = new Set(holidayRows.map((h) => h.holiday_date));
  // Reconcile overtime_approvals (explicit per-day multiplier) & overtime_requests without double-counting the same shift date
  const approvalDates = new Set();
  const tierMap = new Map();
  const addTierEntry = (mult, mins) => {
    const m = Math.max(0, Math.round(Number(mins) || 0));
    if (m <= 0) return;
    const key = round2(Number(mult) || defaultOtMultiplier);
    const cur = tierMap.get(key) || { multiplier: key, minutes: 0, entryCount: 0 };
    cur.minutes += m;
    cur.entryCount += 1;
    tierMap.set(key, cur);
  };

  for (const row of otApprovalRows) {
    if (row.work_date) approvalDates.add(row.work_date);
    addTierEntry(Number(row.multiplier) || defaultOtMultiplier, row.approved_ot_minutes);
  }
  for (const row of otReqRows) {
    if (row.shift_date && approvalDates.has(row.shift_date)) continue;
    const isSunday = row.shift_date ? new Date(row.shift_date + 'T00:00:00Z').getUTCDay() === 0 : false;
    const mult = row.pay_multiplier != null ? Number(row.pay_multiplier) : (holidayDates.has(row.shift_date) || isSunday ? 2.0 : defaultOtMultiplier);
    addTierEntry(mult, row.requested_minutes);
  }

  const overtimeTiers = [...tierMap.values()].sort((a, b) => a.multiplier - b.multiplier);
  const approvedOvertimeMinutes = overtimeTiers.reduce((s, t) => s + t.minutes, 0);

  return {
    calendarDays,
    unpaidLeaveDays: Number(unpaidLeave[0].n),
    confirmedAbsenceDays: round2(Number(absences[0].n)),
    approvedOvertimeMinutes,
    overtimeTiers,
    encashmentDays: Number(encash[0].n),
  };
}

async function recalcRunTotals(q, companyId, runId) {
  const rows = await q(
    `SELECT COUNT(*) AS cnt,
            COALESCE(SUM(CASE WHEN status!='Hold' THEN total_earnings ELSE 0 END),0) AS gross,
            COALESCE(SUM(CASE WHEN status!='Hold' THEN total_deductions ELSE 0 END),0) AS ded,
            COALESCE(SUM(CASE WHEN status!='Hold' THEN total_employer_contrib ELSE 0 END),0) AS er,
            COALESCE(SUM(CASE WHEN status!='Hold' THEN net_pay ELSE 0 END),0) AS net
     FROM payslips WHERE company_id=? AND payroll_run_id=?`,
    [companyId, runId]
  );
  const t = rows[0];
  await q(
    'UPDATE payroll_runs SET employee_count=?,total_gross=?,total_deductions=?,total_employer_contrib=?,total_net_pay=?,updated_at=? WHERE id=? AND company_id=?',
    [Number(t.cnt), round2(t.gross), round2(t.ded), round2(t.er), round2(t.net), new Date().toISOString(), runId, companyId]
  );
}

function financialYearRange(period, fyStartMonth = 4) {
  const yr = Number(period.slice(0, 4));
  const mo = Number(period.slice(5, 7));
  const startYear = mo >= fyStartMonth ? yr : yr - 1;
  const fromPeriod = `${startYear}-${String(fyStartMonth).padStart(2, '0')}`;
  return { fromPeriod, toPeriod: period, fyLabel: `FY ${startYear}-${String(startYear + 1).slice(-2)}` };
}

export function registerSalaryPayroll(app, { db, auth, can, wrap, audit }) {
  const canEditSalary = can('payroll.prepare', 'payroll.close');
  const linkedEmployee = async (q, user) => {
    const rows = await q(
      'SELECT e.id,e.employee_number,e.display_name,e.email FROM employee_accounts a JOIN employees e ON e.id=a.employee_id AND e.company_id=a.company_id WHERE a.user_id=? AND a.company_id=? AND e.status=?',
      [user.id, user.company_id, 'Active']
    );
    if (!rows.length) throw fail('No active employee profile linked to this account.', 403);
    return rows[0];
  };

  async function loadCompanyPfPolicy(q, companyId) {
    const rows = await q('SELECT pf_calculation_basis, pf_wage_ceiling FROM companies WHERE id=?', [companyId]);
    const basis = PF_BASIS_VALUES.includes(rows[0]?.pf_calculation_basis) ? rows[0].pf_calculation_basis : 'statutory_ceiling';
    const wageCeiling = Math.max(1000, Number(rows[0]?.pf_wage_ceiling) || 15000);
    return { calculationBasis: basis, wageCeiling };
  }

  // ==================== 0. COMPANY PF CALCULATION BASIS ====================
  app.get('/api/salary/pf-policy', auth, can('payroll.read'), wrap(async (req, res) => {
    res.json(await loadCompanyPfPolicy(requestScopedDb(db,req.user).query, req.user.company_id));
  }));

  app.put('/api/salary/pf-policy', auth, canEditSalary, wrap(async (req, res) => {
    const d = z.object({
      calculationBasis: z.enum(['full_basic', 'statutory_ceiling', 'employee_specific']),
      wageCeiling: z.coerce.number().int().min(1000).max(200000).default(15000),
    }).parse(req.body);
    await requestScopedDb(db,req.user).transaction(async q => {
      await q(
        'UPDATE companies SET pf_calculation_basis=?, pf_wage_ceiling=? WHERE id=?',
        [d.calculationBasis, d.wageCeiling, req.user.company_id]
      );
      await audit(q, req.user, 'salary.pf_policy_updated', req.user.company_id);
    });
    res.json(d);
  }));

  // ==================== 1. SALARY COMPONENTS ====================
  app.get('/api/salary/components', auth, can('payroll.read'), wrap(async (req, res) => {
    await requestScopedDb(db,req.user).transaction(async q => ensureDefaultSalaryComponents(q, req.user.company_id));
    const rows = await requestScopedDb(db,req.user).query(
      'SELECT * FROM salary_components WHERE company_id=? ORDER BY display_order ASC, name ASC',
      [req.user.company_id]
    );
    res.json(rows);
  }));

  app.post('/api/salary/components', auth, canEditSalary, wrap(async (req, res) => {
    const d = z.object({
      code: text(1, 32).transform(s => s.toUpperCase().replace(/[^A-Z0-9_]/g, '')),
      name: text(1, 120),
      category: z.enum(['earning', 'deduction', 'employer_contribution']),
      calcType: z.enum(['percent_of_ctc', 'percent_of_basic', 'fixed', 'balance', 'statutory']),
      defaultValue: z.number().min(0).max(10000000).default(0),
      taxable: z.boolean().default(true),
      prorateOnLop: z.boolean().default(true),
      displayOrder: z.number().int().min(1).max(999).default(55),
    }).parse(req.body);
    if (!d.code) throw fail('Component code must include letters or numbers.', 400);
    const id = randomUUID();
    await requestScopedDb(db,req.user).transaction(async q => {
      await q(
        `INSERT INTO salary_components(id,company_id,code,name,category,calc_type,default_value,taxable,prorate_on_lop,is_statutory,display_order,status,created_at)
         VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        [id, req.user.company_id, d.code, d.name, d.category, d.calcType, d.defaultValue, d.taxable ? 1 : 0, d.prorateOnLop ? 1 : 0, d.calcType === 'statutory' ? 1 : 0, d.displayOrder, 'Active', new Date().toISOString()]
      );
      await audit(q, req.user, 'salary.component_created', id);
    });
    res.status(201).json({ id });
  }));

  app.patch('/api/salary/components/:id', auth, canEditSalary, wrap(async (req, res) => {
    const id = z.string().uuid().parse(req.params.id);
    const d = z.object({
      name: text(1, 120).optional(),
      defaultValue: z.number().min(0).max(10000000).optional(),
      taxable: z.boolean().optional(),
      prorateOnLop: z.boolean().optional(),
      status: z.enum(['Active', 'Inactive']).optional(),
    }).parse(req.body);
    await requestScopedDb(db,req.user).transaction(async q => {
      const rows = await q('SELECT * FROM salary_components WHERE id=? AND company_id=?', [id, req.user.company_id]);
      if (!rows.length) throw fail('Salary component not found.', 404);
      const cur = rows[0];
      await q(
        'UPDATE salary_components SET name=?,default_value=?,taxable=?,prorate_on_lop=?,status=? WHERE id=? AND company_id=?',
        [
          d.name ?? cur.name,
          d.defaultValue ?? cur.default_value,
          d.taxable === undefined ? cur.taxable : d.taxable ? 1 : 0,
          d.prorateOnLop === undefined ? cur.prorate_on_lop : d.prorateOnLop ? 1 : 0,
          d.status ?? cur.status,
          id,
          req.user.company_id,
        ]
      );
      await audit(q, req.user, 'salary.component_updated', id);
    });
    res.status(204).end();
  }));

  app.delete('/api/salary/components/:id', auth, canEditSalary, wrap(async (req, res) => {
    const id = z.string().uuid().parse(req.params.id);
    await requestScopedDb(db,req.user).transaction(async q => {
      const c = req.user.company_id;
      const rows = await q('SELECT id, code, name, is_statutory FROM salary_components WHERE id=? AND company_id=?', [id, c]);
      if (!rows.length) throw fail('Salary component not found.', 404);
      const cur = rows[0];
      if (Number(cur.is_statutory) === 1 || cur.code === 'BASIC') {
        throw fail('System statutory or core Basic pay components cannot be deleted.', 409);
      }
      const tpls = await q('SELECT name, components_json FROM salary_templates WHERE company_id=?', [c]);
      const usedBy = tpls.find(t => safeJson(t.components_json, []).some(item => String(item.code || '').toUpperCase() === String(cur.code || '').toUpperCase()));
      if (usedBy) throw fail(`Cannot delete "${cur.name}" because CTC template "${usedBy.name}" references it. Deactivate it instead.`, 409);
      if (db.provider === 'mssql') await q('EXEC dbo.inattend_scoped_delete_salary_component ?, ?', [id, c]);
      else await q('DELETE FROM salary_components WHERE id=? AND company_id=?', [id, c]);
      await audit(q, req.user, 'salary.component_deleted', id);
    });
    res.status(204).end();
  }));

  // ==================== 2. SALARY TEMPLATES ====================
  const templateComponentSchema = z.object({
    code: text(1, 32).transform(s => s.toUpperCase()),
    name: text(1, 120),
    calcType: z.enum(['percent_of_ctc', 'percent_of_basic', 'fixed', 'balance']),
    value: z.number().min(0).max(10000000),
    prorateOnLop: z.boolean().default(true),
  });

  app.get('/api/salary/templates', auth, can('payroll.read'), wrap(async (req, res) => {
    const rows = await requestScopedDb(db,req.user).query(
      `SELECT t.*, (SELECT COUNT(*) FROM employee_salary_structures s WHERE s.company_id=t.company_id AND s.template_id=t.id AND s.status='Active') AS assigned_count
       FROM salary_templates t WHERE t.company_id=? ORDER BY t.name ASC`,
      [req.user.company_id]
    );
    res.json(rows.map(r => ({
      ...r,
      pf_applicable: Number(r.pf_applicable) === 1,
      esi_applicable: Number(r.esi_applicable) === 1,
      pt_applicable: Number(r.pt_applicable) === 1,
      components: safeJson(r.components_json, DEFAULT_TEMPLATE_COMPONENTS),
      assigned_count: Number(r.assigned_count || 0),
    })));
  }));

  app.post('/api/salary/templates', auth, canEditSalary, wrap(async (req, res) => {
    const d = z.object({
      code: text(1, 32).transform(s => s.toUpperCase().replace(/[^A-Z0-9_-]/g, '')),
      name: text(1, 140),
      description: optText(400),
      pfApplicable: z.boolean().default(true),
      pfWageCeiling: z.number().min(0).max(500000).default(15000),
      esiApplicable: z.boolean().default(true),
      ptApplicable: z.boolean().default(true),
      otMultiplier: z.number().min(1).max(4).default(1.5),
      components: z.array(templateComponentSchema).min(1).max(20),
    }).parse(req.body);
    if (!d.code) throw fail('Template code is required.', 400);
    const id = randomUUID();
    await requestScopedDb(db,req.user).transaction(async q => {
      await q(
        `INSERT INTO salary_templates(id,company_id,code,name,description,pf_applicable,pf_wage_ceiling,esi_applicable,pt_applicable,tds_default_pct,ot_multiplier,components_json,status,created_at,created_by)
         VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        [id, req.user.company_id, d.code, d.name, d.description || null, d.pfApplicable ? 1 : 0, d.pfWageCeiling, d.esiApplicable ? 1 : 0, d.ptApplicable ? 1 : 0, 0, d.otMultiplier, JSON.stringify(d.components), 'Active', new Date().toISOString(), req.user.id]
      );
      await audit(q, req.user, 'salary.template_created', id);
    });
    res.status(201).json({ id });
  }));

  app.put('/api/salary/templates/:id', auth, canEditSalary, wrap(async (req, res) => {
    const id = z.string().uuid().parse(req.params.id);
    const d = z.object({
      name: text(1, 140),
      description: optText(400),
      pfApplicable: z.boolean(),
      pfWageCeiling: z.number().min(0).max(500000),
      esiApplicable: z.boolean(),
      ptApplicable: z.boolean(),
      otMultiplier: z.number().min(1).max(4),
      status: z.enum(['Active', 'Inactive']).default('Active'),
      components: z.array(templateComponentSchema).min(1).max(20),
    }).parse(req.body);
    await requestScopedDb(db,req.user).transaction(async q => {
      const existing = await q('SELECT id FROM salary_templates WHERE id=? AND company_id=?', [id, req.user.company_id]);
      if (!existing.length) throw fail('Salary template not found.', 404);
      await q(
        `UPDATE salary_templates SET name=?,description=?,pf_applicable=?,pf_wage_ceiling=?,esi_applicable=?,pt_applicable=?,ot_multiplier=?,components_json=?,status=? WHERE id=? AND company_id=?`,
        [d.name, d.description || null, d.pfApplicable ? 1 : 0, d.pfWageCeiling, d.esiApplicable ? 1 : 0, d.ptApplicable ? 1 : 0, d.otMultiplier, JSON.stringify(d.components), d.status, id, req.user.company_id]
      );
      await audit(q, req.user, 'salary.template_updated', id);
    });
    res.status(204).end();
  }));

  app.delete('/api/salary/templates/:id', auth, canEditSalary, wrap(async (req, res) => {
    const id = z.string().uuid().parse(req.params.id);
    await requestScopedDb(db,req.user).transaction(async q => {
      const c = req.user.company_id;
      const existing = await q('SELECT id, name FROM salary_templates WHERE id=? AND company_id=?', [id, c]);
      if (!existing.length) throw fail('Salary template not found.', 404);
      const assigned = await q('SELECT id FROM employee_salary_structures WHERE company_id=? AND template_id=? LIMIT 1', [c, id]);
      if (assigned.length) throw fail(`Cannot delete "${existing[0].name}" because employee salary structures reference it.`, 409);
      if (db.provider === 'mssql') await q('EXEC dbo.inattend_scoped_delete_salary_template ?, ?', [id, c]);
      else await q('DELETE FROM salary_templates WHERE id=? AND company_id=?', [id, c]);
      await audit(q, req.user, 'salary.template_deleted', id);
    });
    res.status(204).end();
  }));

  // ==================== 3. LIVE CTC PREVIEW CALCULATOR ====================
  app.post('/api/salary/preview', auth, can('payroll.read'), wrap(async (req, res) => {
    const d = z.object({
      annualCtc: z.number().min(0).max(500000000),
      templateId: z.string().uuid().optional().or(z.literal('').transform(() => undefined)),
      components: z.array(templateComponentSchema).optional(),
      pfEnabled: z.boolean().default(true),
      pfCapped: z.boolean().default(true),
      pfBasis: z.enum(['inherit', 'full_basic', 'statutory_ceiling']).default('inherit'),
      esiEnabled: z.boolean().default(true),
      ptEnabled: z.boolean().default(true),
      taxRegime: z.enum(['new', 'old']).default('new'),
      monthlyTdsOverride: z.number().min(0).max(10000000).nullable().optional(),
    }).parse(req.body);

    const pfPolicy = await loadCompanyPfPolicy(requestScopedDb(db,req.user).query, req.user.company_id);
    let components = d.components;
    let pfWageCeiling = pfPolicy.wageCeiling;
    if (!components && d.templateId) {
      const t = await requestScopedDb(db,req.user).query('SELECT components_json,pf_wage_ceiling FROM salary_templates WHERE id=? AND company_id=?', [d.templateId, req.user.company_id]);
      if (t.length) {
        components = safeJson(t[0].components_json, DEFAULT_TEMPLATE_COMPONENTS);
        pfWageCeiling = Number(t[0].pf_wage_ceiling) || pfPolicy.wageCeiling;
      }
    }
    res.json(computeStructureBreakdown({
      annualCtc: d.annualCtc,
      components,
      pfEnabled: d.pfEnabled,
      pfCapped: d.pfCapped,
      pfBasis: d.pfBasis,
      pfWageCeiling,
      companyPfBasis: pfPolicy.calculationBasis,
      companyPfWageCeiling: pfPolicy.wageCeiling,
      esiEnabled: d.esiEnabled,
      ptEnabled: d.ptEnabled,
      taxRegime: d.taxRegime,
      monthlyTdsOverride: d.monthlyTdsOverride,
      statutoryMode: req.features.payrollMode,
    }));
  }));

  // ==================== 4. EMPLOYEE SALARY STRUCTURES ====================
  app.get('/api/salary/employees', auth, can('payroll.read'), wrap(async (req, res) => {
    const c = req.user.company_id;
    const today = new Date().toISOString().slice(0, 10);
    const emps = await requestScopedDb(db,req.user).query(
      `SELECT e.id,e.employee_number,e.display_name,e.email,e.status,
              em.start_date AS hire_date,
              s.name AS site_name, dp.name AS department_name, dg.name AS designation_name
       FROM employees e
       LEFT JOIN employments em ON em.employee_id=e.id AND em.company_id=e.company_id AND em.start_date<=? AND (em.end_date IS NULL OR em.end_date>=?)
       LEFT JOIN employee_assignments a ON a.employment_id=em.id AND a.effective_from<=? AND (a.effective_to IS NULL OR a.effective_to>=?)
       LEFT JOIN sites s ON s.id=a.site_id AND s.company_id=e.company_id
       LEFT JOIN org_masters dp ON dp.id=a.department_id AND dp.company_id=e.company_id
       LEFT JOIN org_masters dg ON dg.id=a.designation_id AND dg.company_id=e.company_id
       WHERE e.company_id=? AND e.status='Active'
       ORDER BY e.display_name ASC`,
      [today, today, today, today, c]
    );
    const activeStructs = await requestScopedDb(db,req.user).query(
      `SELECT es.*, t.name AS template_name, t.code AS template_code
       FROM employee_salary_structures es
       LEFT JOIN salary_templates t ON t.id=es.template_id AND t.company_id=es.company_id
       WHERE es.company_id=? AND es.status='Active'
       ORDER BY es.effective_from DESC, es.created_at DESC`,
      [c]
    );
    const pfPolicy = await loadCompanyPfPolicy(requestScopedDb(db,req.user).query, c);
    const byEmp = new Map();
    for (const st of activeStructs) {
      if (!byEmp.has(st.employee_id)) byEmp.set(st.employee_id, st);
    }

    const rows = emps.map(e => {
      const st = byEmp.get(e.id) || null;
      const effPf = st
        ? resolveEffectivePf({
            companyBasis: pfPolicy.calculationBasis,
            companyCeiling: pfPolicy.wageCeiling,
            pfEnabled: Number(st.pf_enabled) === 1,
            pfBasis: st.pf_basis || 'inherit',
            pfCapped: Number(st.pf_capped) === 1,
          })
        : null;
      return {
        employeeId: e.id,
        employeeNumber: e.employee_number,
        displayName: e.display_name,
        email: e.email,
        hireDate: e.hire_date,
        siteName: e.site_name || 'Unassigned',
        departmentName: e.department_name || '—',
        designationName: e.designation_name || '—',
        structure: st
          ? {
              id: st.id,
              templateId: st.template_id,
              templateName: st.template_name || 'Custom Structure',
              effectiveFrom: st.effective_from,
              annualCtc: Number(st.annual_ctc),
              monthlyGross: Number(st.monthly_gross),
              currency: st.currency,
              payBasis: st.pay_basis,
              pfEnabled: Number(st.pf_enabled) === 1,
              pfCapped: Number(st.pf_capped) === 1,
              pfBasis: st.pf_basis || 'inherit',
              effectivePfLabel: effPf?.label || 'PF',
              esiEnabled: Number(st.esi_enabled) === 1,
              ptEnabled: Number(st.pt_enabled) === 1,
              taxRegime: st.tax_regime || 'new',
              monthlyTdsOverride: st.monthly_tds_override !== null ? Number(st.monthly_tds_override) : null,
              otMultiplier: Number(st.ot_multiplier || 1.5),
              components: safeJson(st.components_json, []),
              bankName: st.bank_name || '',
              bankAccountNo: st.bank_account_no || '',
              bankAccountMasked: maskAccount(st.bank_account_no),
              bankIfsc: st.bank_ifsc || '',
              panNumber: st.pan_number || '',
              uanNumber: st.uan_number || '',
              pfNumber: st.pf_number || '',
              esiNumber: st.esi_number || '',
              revisionReason: st.revision_reason || '',
            }
          : null,
      };
    });

    const configured = rows.filter(r => r.structure);
    const totalMonthlyCtc = round2(configured.reduce((s, r) => s + r.structure.annualCtc / 12, 0));
    const totalMonthlyGross = round2(configured.reduce((s, r) => s + r.structure.monthlyGross, 0));
    const avgAnnualCtc = configured.length ? round0(configured.reduce((s, r) => s + r.structure.annualCtc, 0) / configured.length) : 0;

    res.json({
      payrollMode: req.features.payrollMode,
      pfPolicy,
      summary: {
        totalEmployees: rows.length,
        configuredCount: configured.length,
        missingCount: rows.length - configured.length,
        totalMonthlyCtc,
        totalMonthlyGross,
        avgAnnualCtc,
      },
      employees: rows,
    });
  }));

  app.get('/api/salary/employees/:employeeId/history', auth, can('payroll.read'), wrap(async (req, res) => {
    const employeeId = z.string().uuid().parse(req.params.employeeId);
    const rows = await requestScopedDb(db,req.user).query(
      `SELECT es.*, t.name AS template_name
       FROM employee_salary_structures es
       LEFT JOIN salary_templates t ON t.id=es.template_id AND t.company_id=es.company_id
       WHERE es.company_id=? AND es.employee_id=?
       ORDER BY es.effective_from DESC, es.created_at DESC`,
      [req.user.company_id, employeeId]
    );
    res.json(rows.map(r => ({
      ...r,
      annual_ctc: Number(r.annual_ctc),
      monthly_gross: Number(r.monthly_gross),
      pf_enabled: Number(r.pf_enabled) === 1,
      pf_capped: Number(r.pf_capped) === 1,
      esi_enabled: Number(r.esi_enabled) === 1,
      pt_enabled: Number(r.pt_enabled) === 1,
      components: safeJson(r.components_json, []),
      bank_account_masked: maskAccount(r.bank_account_no),
    })));
  }));

  app.post('/api/salary/employees/:employeeId', auth, canEditSalary, wrap(async (req, res) => {
    const employeeId = z.string().uuid().parse(req.params.employeeId);
    const d = z.object({
      templateId: z.string().uuid().optional().or(z.literal('').transform(() => undefined)),
      effectiveFrom: isoDate,
      annualCtc: z.number().min(12000).max(500000000),
      currency: text(3, 12).default('INR'),
      payBasis: z.enum(['monthly', 'daily']).default('monthly'),
      pfEnabled: z.boolean().default(true),
      pfCapped: z.boolean().default(true),
      pfBasis: z.enum(['inherit', 'full_basic', 'statutory_ceiling']).default('inherit'),
      esiEnabled: z.boolean().default(true),
      ptEnabled: z.boolean().default(true),
      taxRegime: z.enum(['new', 'old']).default('new'),
      monthlyTdsOverride: z.number().min(0).max(10000000).nullable().optional(),
      otMultiplier: z.number().min(1).max(4).default(1.5),
      components: z.array(templateComponentSchema).optional(),
      bankName: optText(120),
      bankAccountNo: optText(64),
      bankIfsc: optText(32),
      panNumber: optText(32),
      uanNumber: optText(32),
      pfNumber: optText(40),
      esiNumber: optText(40),
      revisionReason: optText(400),
    }).parse(req.body);

    const id = randomUUID();
    await requestScopedDb(db,req.user).transaction(async q => {
      const c = req.user.company_id;
      const emp = await q('SELECT id FROM employees WHERE id=? AND company_id=?', [employeeId, c]);
      if (!emp.length) throw fail('Employee not found.', 404);

      const pfPolicy = await loadCompanyPfPolicy(q, c);
      let rules = d.components;
      let pfWageCeiling = pfPolicy.wageCeiling;
      if (d.templateId) {
        const tpl = await q('SELECT components_json,pf_wage_ceiling FROM salary_templates WHERE id=? AND company_id=?', [d.templateId, c]);
        if (!tpl.length) throw fail('Salary template not found.', 404);
        if (!rules) rules = safeJson(tpl[0].components_json, DEFAULT_TEMPLATE_COMPONENTS);
        pfWageCeiling = Number(tpl[0].pf_wage_ceiling) || pfPolicy.wageCeiling;
      }

      const effectivePfCapped = d.pfBasis === 'full_basic' ? false : d.pfBasis === 'statutory_ceiling' ? true : d.pfCapped;
      const calc = computeStructureBreakdown({
        annualCtc: d.annualCtc,
        components: rules,
        pfEnabled: d.pfEnabled,
        pfCapped: effectivePfCapped,
        pfBasis: d.pfBasis,
        pfWageCeiling,
        companyPfBasis: pfPolicy.calculationBasis,
        companyPfWageCeiling: pfPolicy.wageCeiling,
        esiEnabled: d.esiEnabled,
        ptEnabled: d.ptEnabled,
        taxRegime: d.taxRegime,
        monthlyTdsOverride: d.monthlyTdsOverride,
        statutoryMode: req.features.payrollMode,
      });

      // Supersede any existing Active structure for this employee cleanly
      const prevActive = await q("SELECT id,effective_from,bank_account_no FROM employee_salary_structures WHERE company_id=? AND employee_id=? AND status='Active'", [c, employeeId]);
      const preservedBankAccountNo = d.bankAccountNo || prevActive.find(p => p.bank_account_no)?.bank_account_no || null;
      for (const prev of prevActive) {
        const end = d.effectiveFrom > prev.effective_from ? dayBefore(d.effectiveFrom) : prev.effective_from;
        await q("UPDATE employee_salary_structures SET status='Superseded', effective_to=? WHERE id=? AND company_id=?", [end, prev.id, c]);
      }

      await q(
        `INSERT INTO employee_salary_structures(
          id,company_id,employee_id,template_id,effective_from,effective_to,annual_ctc,monthly_gross,currency,pay_basis,
          pf_enabled,pf_capped,pf_basis,esi_enabled,pt_enabled,tax_regime,monthly_tds_override,ot_multiplier,components_json,
          bank_name,bank_account_no,bank_ifsc,pan_number,uan_number,pf_number,esi_number,revision_reason,status,created_at,created_by
        ) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        [
          id, c, employeeId, d.templateId || null, d.effectiveFrom, null,
          calc.annualCtc, calc.monthlyGross, d.currency, d.payBasis,
          d.pfEnabled ? 1 : 0, effectivePfCapped ? 1 : 0, d.pfBasis, d.esiEnabled ? 1 : 0, d.ptEnabled ? 1 : 0,
          d.taxRegime, d.monthlyTdsOverride ?? null, d.otMultiplier, JSON.stringify(calc.earnings),
          d.bankName || null, preservedBankAccountNo, d.bankIfsc ? d.bankIfsc.toUpperCase() : null,
          d.panNumber ? d.panNumber.toUpperCase() : null, d.uanNumber || null, d.pfNumber || null, d.esiNumber || null,
          d.revisionReason || (prevActive.length ? 'Compensation revision' : 'Initial salary structure'),
          'Active', new Date().toISOString(), req.user.id,
        ]
      );
      await audit(q, req.user, prevActive.length ? 'salary.structure_revised' : 'salary.structure_assigned', employeeId);
    });
    res.status(201).json({ id });
  }));

  // ==================== 5. MONTHLY PAYROLL RUNS & PAYSLIPS ====================
  app.get('/api/payroll-runs', auth, can('payroll.read'), wrap(async (req, res) => {
    const runs = await requestScopedDb(db,req.user).query(
      `SELECT r.*,
              (SELECT COUNT(*) FROM payslips p WHERE p.payroll_run_id=r.id AND p.status='Hold') AS hold_count,
              (SELECT COUNT(*) FROM payslips p WHERE p.payroll_run_id=r.id AND p.status='Published') AS published_count,
              u1.display_name AS generated_by_name,
              u2.display_name AS approved_by_name,
              u3.display_name AS published_by_name
       FROM payroll_runs r
       LEFT JOIN users u1 ON u1.id=r.generated_by
       LEFT JOIN users u2 ON u2.id=r.approved_by
       LEFT JOIN users u3 ON u3.id=r.published_by
       WHERE r.company_id=?
       ORDER BY r.period DESC`,
      [req.user.company_id]
    );
    res.json(runs.map(r => ({
      ...r,
      employee_count: Number(r.employee_count),
      hold_count: Number(r.hold_count || 0),
      published_count: Number(r.published_count || 0),
      total_gross: Number(r.total_gross),
      total_deductions: Number(r.total_deductions),
      total_employer_contrib: Number(r.total_employer_contrib),
      total_net_pay: Number(r.total_net_pay),
    })));
  }));

  async function loadEmployeeTaxContext(q, companyId, employeeId, period, fyStartMonth) {
    const fy = fyContextForPeriod(period, fyStartMonth);
    const declRows = await q(
      `SELECT * FROM tax_declarations
       WHERE company_id=? AND employee_id=? AND status='Approved' AND financial_year IN (?,?,?)
       ORDER BY reviewed_at DESC, submitted_at DESC LIMIT 1`,
      [companyId, employeeId, fy.fyShort, fy.fyLong, fy.fyLabel]
    );
    const priorSlips = await q(
      `SELECT total_earnings, reimbursement_amount, deductions_json
       FROM payslips
       WHERE company_id=? AND employee_id=? AND period>=? AND period<? AND status='Published'`,
      [companyId, employeeId, fy.fromPeriod, period]
    );

    let ytdTaxableEarnings = 0;
    let ytdTdsPaid = 0;
    for (const ps of priorSlips) {
      ytdTaxableEarnings = addExact([ytdTaxableEarnings, Math.max(0, subExact(ps.total_earnings ?? 0, ps.reimbursement_amount ?? 0))]);
      const deds = safeJson(ps.deductions_json, []);
      for (const d of deds) {
        if (d.code === 'TDS' || d.code === 'RETRO_TDS') ytdTdsPaid = addExact([ytdTdsPaid, d.amount ?? 0]);
      }
    }

    return {
      fy,
      approvedTaxDeclaration: declRows[0] || null,
      ytdTaxableEarnings: round2(ytdTaxableEarnings),
      ytdTdsPaid: round0(ytdTdsPaid),
      ytdMonthsPaid: priorSlips.length,
    };
  }

  async function buildRunPayslips(q, { companyId, runId, period, draftId, statutoryMode, preserveAdjustments = false }) {
    const blockers = [];
    const arrears = await arrearsByEmployee(q, companyId, draftId, blockers);
    if (blockers.length) throw fail(blockers[0], 409);
    const start = period + '-01';
    const next = new Date(Date.UTC(Number(period.slice(0, 4)), Number(period.slice(5, 7)), 1)).toISOString().slice(0, 10);
    const now = new Date().toISOString();

    await ensureDefaultPtSlabs(q, companyId);
    const stateRules = await loadPayrollStateRules(q,companyId);
    const employees = await q(
      `SELECT DISTINCT e.id,e.employee_number,e.display_name,e.email,
              ${stateRules?.ptCategorySlot ? 'e.'+stateRules.ptCategorySlot : 'NULL'} AS pt_category,
              em.start_date AS hire_date,
              s.id AS site_id, s.name AS site_name, s.state AS site_state,
              dp.name AS department_name, dg.name AS designation_name
       FROM employees e
       JOIN employments em ON em.employee_id=e.id AND em.company_id=e.company_id
       LEFT JOIN employee_assignments a ON a.employment_id=em.id AND a.effective_from<? AND (a.effective_to IS NULL OR a.effective_to>=?)
       LEFT JOIN sites s ON s.id=a.site_id AND s.company_id=e.company_id
       LEFT JOIN org_masters dp ON dp.id=a.department_id AND dp.company_id=e.company_id
       LEFT JOIN org_masters dg ON dg.id=a.designation_id AND dg.company_id=e.company_id
       WHERE e.company_id=? AND em.start_date<? AND (em.end_date IS NULL OR em.end_date>=?)
       ORDER BY e.display_name ASC`,
      [next, start, companyId, next, start]
    );
    const compRows = await q('SELECT fy_start_month FROM companies WHERE id=?', [companyId]);
    const ptSlabs = await q('SELECT * FROM pt_state_slabs WHERE company_id=? AND active=1', [companyId]);
    const lwfRows = await q('SELECT * FROM lwf_state_configs WHERE company_id=?', [companyId]);

    const fyStartMonth = Number(compRows[0]?.fy_start_month) || 4;
    const lwfConfig = lwfRows[0] || null;

    const existingMap = new Map();
    if (preserveAdjustments) {
      const existing = await q('SELECT * FROM payslips WHERE company_id=? AND payroll_run_id=?', [companyId, runId]);
      for (const p of existing) existingMap.set(p.employee_id, p);
    }

    const pfPolicy = await loadCompanyPfPolicy(q, companyId);
    const queued = await queuedRevisions(q, companyId, period);
    const skippedMissing = [];
    let generatedCount = 0;

    for (const emp of employees) {
      const structs = await q(
        `SELECT * FROM employee_salary_structures
         WHERE company_id=? AND employee_id=? AND effective_from<? AND (effective_to IS NULL OR effective_to>=?)
         ORDER BY effective_from DESC, created_at DESC LIMIT 1`,
        [companyId, emp.id, next, start]
      );
      let structure = structs[0];
      if (!structure) {
        const fallback = await q(
          "SELECT * FROM employee_salary_structures WHERE company_id=? AND employee_id=? AND status='Active' ORDER BY effective_from DESC LIMIT 1",
          [companyId, emp.id]
        );
        structure = fallback[0];
      }
      if (!structure) {
        skippedMissing.push({ employeeId: emp.id, employeeNumber: emp.employee_number, displayName: emp.display_name });
        continue;
      }

      const att = await fetchEmployeeAttendanceMetrics(q, companyId, emp.id, period, Number(structure.ot_multiplier) || 1.5);
      const taxCtx = await loadEmployeeTaxContext(q, companyId, emp.id, period, fyStartMonth);
      const expRows = await q("SELECT COALESCE(SUM(amount),0) AS amt FROM expense_claims WHERE company_id=? AND employee_id=? AND status='Approved' AND COALESCE(payout_mode,'payroll')='payroll' AND paid_in_run_id IS NULL", [companyId, emp.id]);
      const loanRows = await q("SELECT id, emi_amount, remaining_balance FROM employee_loans WHERE company_id=? AND employee_id=? AND status='Active' AND start_period<=? AND remaining_balance>0", [companyId, emp.id, period]);
      const allowanceRosters = await q(
        `SELECT r.id, r.shift_date, r.capture_start, r.capture_end, m.shift_allowance, m.allowance_label, m.name AS shift_name
         FROM active_shift_rosters r
         JOIN shift_masters m ON m.id=r.shift_master_id AND m.company_id=r.company_id
         WHERE r.company_id=? AND r.employee_id=? AND r.status='Published'
           AND r.shift_date>=? AND r.shift_date<? AND COALESCE(m.shift_allowance, 0) > 0`,
        [companyId, emp.id, start, next]
      );
      const retroRows = queued.get(emp.id) ?? [];
      let shiftAllowancePay = 0;
      let shiftAllowanceDays = 0;
      const allowanceLabels = new Set();
      for (const rst of allowanceRosters) {
        const punchedIn = await q(
          "SELECT id FROM punches WHERE company_id=? AND employee_id=? AND direction='IN' AND occurred_at>=? AND occurred_at<=? LIMIT 1",
          [companyId, emp.id, rst.capture_start, rst.capture_end]
        );
        if (punchedIn.length) {
          shiftAllowancePay = addExact([shiftAllowancePay, rst.shift_allowance ?? 0]);
          shiftAllowanceDays += 1;
          allowanceLabels.add(rst.allowance_label || rst.shift_name || 'Shift / Night Allowance');
        }
      }
      shiftAllowancePay = round2(shiftAllowancePay);
      const shiftAllowanceLabel = allowanceLabels.size === 1 ? [...allowanceLabels][0] : 'Shift / Night Allowance';

      const retroArrearsAmount = addExact(retroRows.map(r => r.earnings_delta ?? 0));
      const retroPfDelta = addExact(retroRows.map(r => r.pf_delta ?? 0));
      const retroTdsDelta = addExact(retroRows.map(r => r.tds_delta ?? 0));
      const retroArrearsPeriods = [...new Set(retroRows.map(r => r.source_period))].join(', ');

      const approvedExpenses = round2(expRows[0]?.amt || 0);
      const loanEmiAmount = addExact(loanRows.map(l => Math.min(decimalToNumberExact(l.emi_amount ?? 0), decimalToNumberExact(l.remaining_balance ?? 0))));
      const prev = existingMap.get(emp.id);
      const bonusAmount = prev ? decimalToNumberExact(prev.bonus_amount ?? 0) : 0;
      const reimbursementAmount = prev ? Math.max(decimalToNumberExact(prev.reimbursement_amount ?? 0), approvedExpenses) : approvedExpenses;
      const otherDeductionAmount = prev ? decimalToNumberExact(prev.other_deduction_amount ?? 0) : 0;
      const adjustmentNote = prev ? prev.adjustment_note : null;
      const slipStatus = prev && prev.status === 'Hold' ? 'Hold' : 'Draft';

      const employeeStateCode = emp.site_state || lwfConfig?.state_code || null;

      const calc = computePayslipValues({
        structure,
        period,
        ...att,
        ...arrears.get(emp.id),
        bonusAmount,
        reimbursementAmount,
        otherDeductionAmount,
        loanEmiAmount,
        shiftAllowancePay,
        shiftAllowanceDays,
        shiftAllowanceLabel,
        retroArrearsAmount,
        retroPfDelta,
        retroTdsDelta,
        retroArrearsPeriods,
        statutoryMode,
        companyPfBasis: pfPolicy.calculationBasis,
        companyPfWageCeiling: pfPolicy.wageCeiling,
        approvedTaxDeclaration: taxCtx.approvedTaxDeclaration,
        ytdTaxableEarnings: taxCtx.ytdTaxableEarnings,
        ytdTdsPaid: taxCtx.ytdTdsPaid,
        ytdMonthsPaid: taxCtx.ytdMonthsPaid,
        remainingMonthsInFy: taxCtx.fy.remainingMonthsInFy,
        fyLabel: taxCtx.fy.fyLabel,
        ptSlabs,
        employeeStateCode,
        ptCategory: emp.pt_category,
        lwfConfig: welfareForSite(lwfConfig,stateRules,emp.site_state),
      });

      const snapshot = {
        revisionArrearsIds: retroRows.map(r => r.id),
        employeeNumber: emp.employee_number,
        displayName: emp.display_name,
        email: emp.email,
        hireDate: emp.hire_date || null,
        siteId: emp.site_id || null,
        siteName: emp.site_name || 'Unassigned',
        siteState: emp.site_state || '',
        ptCategory: emp.pt_category || null,
        departmentName: emp.department_name || '—',
        designationName: emp.designation_name || '—',
        bankName: structure.bank_name || '',
        bankAccountNo: structure.bank_account_no || '',
        bankIfsc: structure.bank_ifsc || '',
        panNumber: structure.pan_number || '',
        uanNumber: structure.uan_number || '',
        pfNumber: structure.pf_number || '',
        esiNumber: structure.esi_number || '',
        taxRegime: calc.taxBreakdown?.regime || structure.tax_regime || 'new',
      };

      if (prev) {
        await q(
          `UPDATE payslips SET
            status=?,salary_structure_id=?,currency=?,calendar_days=?,payable_days=?,lop_days=?,overtime_minutes=?,
            arrears_days=?,encashment_days=?,annual_ctc=?,monthly_ctc=?,earnings_json=?,deductions_json=?,employer_contrib_json=?,
            gross_earnings=?,overtime_pay=?,encashment_pay=?,arrears_pay=?,shift_allowance_pay=?,shift_allowance_days=?,total_earnings=?,total_deductions=?,total_employer_contrib=?,
            net_pay=?,reimbursement_amount=?,bank_snapshot_json=?,tax_breakdown_json=?,ot_breakdown_json=?,updated_at=?
           WHERE id=? AND company_id=?`,
          [
            slipStatus, structure.id, structure.currency || 'INR', calc.calendarDays, calc.payableDays, calc.lopDays, calc.overtimeMinutes,
            calc.arrearsDays, calc.encashmentDays, calc.annualCtc, calc.monthlyCtc,
            JSON.stringify(calc.earnings), JSON.stringify(calc.deductions), JSON.stringify(calc.employerContributions),
            calc.grossEarnings, calc.overtimePay, calc.encashmentPay, calc.arrearsPay, calc.shiftAllowancePay, calc.shiftAllowanceDays,
            calc.totalEarnings, calc.totalDeductions, calc.totalEmployerContrib, calc.netPay, reimbursementAmount,
            JSON.stringify(snapshot), JSON.stringify(calc.taxBreakdown), JSON.stringify(calc.otBreakdown), now, prev.id, companyId,
          ]
        );
      } else {
        await q(
          `INSERT INTO payslips(
            id,company_id,payroll_run_id,employee_id,period,status,salary_structure_id,currency,
            calendar_days,payable_days,lop_days,overtime_minutes,arrears_days,encashment_days,
            annual_ctc,monthly_ctc,earnings_json,deductions_json,employer_contrib_json,
            bonus_amount,reimbursement_amount,other_deduction_amount,adjustment_note,
            gross_earnings,overtime_pay,encashment_pay,arrears_pay,shift_allowance_pay,shift_allowance_days,total_earnings,total_deductions,total_employer_contrib,
            net_pay,bank_snapshot_json,tax_breakdown_json,ot_breakdown_json,created_at,updated_at
          ) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
          [
            randomUUID(), companyId, runId, emp.id, period, slipStatus, structure.id, structure.currency || 'INR',
            calc.calendarDays, calc.payableDays, calc.lopDays, calc.overtimeMinutes, calc.arrearsDays, calc.encashmentDays,
            calc.annualCtc, calc.monthlyCtc, JSON.stringify(calc.earnings), JSON.stringify(calc.deductions), JSON.stringify(calc.employerContributions),
            bonusAmount, reimbursementAmount, otherDeductionAmount, adjustmentNote,
            calc.grossEarnings, calc.overtimePay, calc.encashmentPay, calc.arrearsPay, calc.shiftAllowancePay, calc.shiftAllowanceDays,
            calc.totalEarnings, calc.totalDeductions, calc.totalEmployerContrib, calc.netPay,
            JSON.stringify(snapshot), JSON.stringify(calc.taxBreakdown), JSON.stringify(calc.otBreakdown), now, now,
          ]
        );
      }
      generatedCount++;
    }

    await recalcRunTotals(q, companyId, runId);
    return { generatedCount, skippedMissing };
  }

  app.post('/api/payroll-runs', auth, canEditSalary, wrap(async (req, res) => {
    const d = z.object({
      period: periodRe,
      payDate: isoDate.optional().or(z.literal('').transform(() => undefined)),
      notes: optText(500),
    }).parse(req.body);

    const id = randomUUID();
    const now = new Date().toISOString();
    let meta = { generatedCount: 0, skippedMissing: [] };

    await requestScopedDb(db,req.user).transaction(async q => {
      const c = req.user.company_id;
      const existing = await q('SELECT id FROM payroll_runs WHERE company_id=? AND period=?', [c, d.period]);
      if (existing.length) throw fail(`A pay run for ${d.period} already exists.`, 409);

      const drafts = await q('SELECT id FROM payroll_period_drafts WHERE company_id=? AND period=?', [c, d.period]);
      const draftId = drafts[0]?.id || null;
      const comp = await q('SELECT currency FROM companies WHERE id=?', [c]);
      const currency = comp[0]?.currency || 'INR';

      // Default pay date: last day of that month
      const lastDay = new Date(Date.UTC(Number(d.period.slice(0, 4)), Number(d.period.slice(5, 7)), 0)).toISOString().slice(0, 10);
      const payDate = d.payDate || lastDay;

      await q(
        `INSERT INTO payroll_runs(id,company_id,period,draft_id,status,pay_date,currency,notes,generated_by,generated_at,updated_at)
         VALUES(?,?,?,?,?,?,?,?,?,?,?)`,
        [id, c, d.period, draftId, 'Draft', payDate, currency, d.notes || null, req.user.id, now, now]
      );

      meta = await buildRunPayslips(q, {
        companyId: c,
        runId: id,
        period: d.period,
        draftId,
        statutoryMode: req.features.payrollMode,
        preserveAdjustments: false,
      });

      if (meta.generatedCount === 0) {
        throw fail('No active employees have a salary structure configured yet. Assign CTC structures first.', 400);
      }

      await audit(q, req.user, 'payroll_run.generated', id);
    });

    res.status(201).json({ id, ...meta });
  }));

  app.get('/api/payroll-runs/:id', auth, can('payroll.read'), wrap(async (req, res) => {
    const id = z.string().uuid().parse(req.params.id);
    const c = req.user.company_id;
    const runs = await requestScopedDb(db,req.user).query(
      `SELECT r.*, u1.display_name AS generated_by_name, u2.display_name AS approved_by_name, u3.display_name AS published_by_name
       FROM payroll_runs r
       LEFT JOIN users u1 ON u1.id=r.generated_by
       LEFT JOIN users u2 ON u2.id=r.approved_by
       LEFT JOIN users u3 ON u3.id=r.published_by
       WHERE r.id=? AND r.company_id=?`,
      [id, c]
    );
    if (!runs.length) throw fail('Pay run not found.', 404);
    const run = runs[0];

    const slips = await requestScopedDb(db,req.user).query(
      'SELECT * FROM payslips WHERE company_id=? AND payroll_run_id=? ORDER BY period DESC, id ASC',
      [c, id]
    );
    const parsedSlips = slips
      .map(p => {
        const snap = safeJson(p.bank_snapshot_json, {});
        return {
          id: p.id,
          employeeId: p.employee_id,
          period: p.period,
          status: p.status,
          currency: p.currency,
          employeeNumber: snap.employeeNumber || '',
          displayName: snap.displayName || '',
          siteName: snap.siteName || 'Unassigned',
          departmentName: snap.departmentName || '—',
          designationName: snap.designationName || '—',
          calendarDays: Number(p.calendar_days),
          payableDays: Number(p.payable_days),
          lopDays: Number(p.lop_days),
          overtimeMinutes: Number(p.overtime_minutes),
          arrearsDays: Number(p.arrears_days),
          encashmentDays: Number(p.encashment_days),
          annualCtc: Number(p.annual_ctc),
          monthlyCtc: Number(p.monthly_ctc),
          grossEarnings: Number(p.gross_earnings),
          overtimePay: Number(p.overtime_pay),
          encashmentPay: Number(p.encashment_pay),
          arrearsPay: Number(p.arrears_pay),
          shiftAllowancePay: Number(p.shift_allowance_pay || 0),
          shiftAllowanceDays: Number(p.shift_allowance_days || 0),
          bonusAmount: Number(p.bonus_amount),
          reimbursementAmount: Number(p.reimbursement_amount),
          otherDeductionAmount: Number(p.other_deduction_amount),
          adjustmentNote: p.adjustment_note || '',
          totalEarnings: Number(p.total_earnings),
          totalDeductions: Number(p.total_deductions),
          totalEmployerContrib: Number(p.total_employer_contrib),
          netPay: Number(p.net_pay),
          earnings: safeJson(p.earnings_json, []),
          deductions: safeJson(p.deductions_json, []),
          employerContributions: safeJson(p.employer_contrib_json, []),
          taxBreakdown: safeJson(p.tax_breakdown_json, null),
          otBreakdown: safeJson(p.ot_breakdown_json, []),
          bankMasked: maskAccount(snap.bankAccountNo),
          bankName: snap.bankName || '',
          publishedAt: p.published_at,
        };
      })
      .sort((a, b) => a.displayName.localeCompare(b.displayName));

    res.json({
      run: {
        ...run,
        employee_count: Number(run.employee_count),
        total_gross: Number(run.total_gross),
        total_deductions: Number(run.total_deductions),
        total_employer_contrib: Number(run.total_employer_contrib),
        total_net_pay: Number(run.total_net_pay),
      },
      payrollMode: req.features.payrollMode,
      payslips: parsedSlips,
    });
  }));

  app.post('/api/payroll-runs/:id/recalculate', auth, canEditSalary, wrap(async (req, res) => {
    const id = z.string().uuid().parse(req.params.id);
    let meta = { generatedCount: 0, skippedMissing: [] };
    await requestScopedDb(db,req.user).transaction(async q => {
      const c = req.user.company_id;
      const runs = await q('SELECT * FROM payroll_runs WHERE id=? AND company_id=?', [id, c]);
      if (!runs.length) throw fail('Pay run not found.', 404);
      if (runs[0].status !== 'Draft') throw fail('Only Draft pay runs can be recalculated.', 409);
      const drafts = await q('SELECT id FROM payroll_period_drafts WHERE company_id=? AND period=?', [c, runs[0].period]);
      meta = await buildRunPayslips(q, {
        companyId: c,
        runId: id,
        period: runs[0].period,
        draftId: drafts[0]?.id || runs[0].draft_id || null,
        statutoryMode: req.features.payrollMode,
        preserveAdjustments: true,
      });
      await audit(q, req.user, 'payroll_run.recalculated', id);
    });
    res.json(meta);
  }));

  app.patch('/api/payroll-runs/:id/payslips/:payslipId', auth, canEditSalary, wrap(async (req, res) => {
    const runId = z.string().uuid().parse(req.params.id);
    const payslipId = z.string().uuid().parse(req.params.payslipId);
    const d = z.object({
      bonusAmount: z.number().min(0).max(50000000).optional(),
      reimbursementAmount: z.number().min(0).max(50000000).optional(),
      otherDeductionAmount: z.number().min(0).max(50000000).optional(),
      adjustmentNote: optText(400),
      status: z.enum(['Draft', 'Hold']).optional(),
    }).parse(req.body);

    await requestScopedDb(db,req.user).transaction(async q => {
      const c = req.user.company_id;
      const runs = await q('SELECT * FROM payroll_runs WHERE id=? AND company_id=?', [runId, c]);
      if (!runs.length) throw fail('Pay run not found.', 404);
      if (runs[0].status !== 'Draft') throw fail('Payslips can only be adjusted while the pay run is in Draft status.', 409);

      const slips = await q('SELECT * FROM payslips WHERE id=? AND payroll_run_id=? AND company_id=?', [payslipId, runId, c]);
      if (!slips.length) throw fail('Payslip not found.', 404);
      const slip = slips[0];

      const structs = await q('SELECT * FROM employee_salary_structures WHERE id=? AND company_id=?', [slip.salary_structure_id, c]);
      if (!structs.length) throw fail('Linked salary structure not found.', 404);

      const bonusAmount = d.bonusAmount ?? Number(slip.bonus_amount || 0);
      const reimbursementAmount = d.reimbursementAmount ?? Number(slip.reimbursement_amount || 0);
      const otherDeductionAmount = d.otherDeductionAmount ?? Number(slip.other_deduction_amount || 0);
      const adjustmentNote = d.adjustmentNote !== undefined ? d.adjustmentNote : slip.adjustment_note;
      const nextStatus = d.status ?? slip.status;

      const snap = safeJson(slip.bank_snapshot_json, {});
      const savedEarnings = safeJson(slip.earnings_json, []);
      const savedDeductions = safeJson(slip.deductions_json, []);
      const deduction = code => savedDeductions.find(row => row.code === code)?.amount ?? 0;
      const existingOtBreakdown = safeJson(slip.ot_breakdown_json, null);
      await ensureDefaultPtSlabs(q, c);
      const pfPolicy = await loadCompanyPfPolicy(q, c);
      const compRows = await q('SELECT fy_start_month FROM companies WHERE id=?', [c]);
      const ptSlabs = await q('SELECT * FROM pt_state_slabs WHERE company_id=? AND active=1', [c]);
      const lwfRows = await q('SELECT * FROM lwf_state_configs WHERE company_id=?', [c]);
      const fyStartMonth = Number(compRows[0]?.fy_start_month) || 4;
      const lwfConfig = lwfRows[0] || null;
      const taxCtx = await loadEmployeeTaxContext(q, c, slip.employee_id, slip.period, fyStartMonth);

      const calc = computePayslipValues({
        structure: structs[0],
        period: slip.period,
        calendarDays: Number(slip.calendar_days),
        unpaidLeaveDays: Number(slip.lop_days),
        confirmedAbsenceDays: 0,
        approvedOvertimeMinutes: Number(slip.overtime_minutes),
        overtimeTiers: Array.isArray(existingOtBreakdown) && existingOtBreakdown.length ? existingOtBreakdown : null,
        arrearsDays: Number(slip.arrears_days),
        arrearsOvertimeMinutes: savedEarnings.find(row => row.code === 'OT_ARREARS')?.minutes ?? 0,
        loanEmiAmount: deduction('LOAN_EMI'),
        retroArrearsAmount: savedEarnings.find(row => row.code === 'RETRO_ARREARS')?.amount ?? 0,
        retroPfDelta: deduction('RETRO_PF'),
        retroTdsDelta: deduction('RETRO_TDS'),
        encashmentDays: Number(slip.encashment_days),
        bonusAmount,
        reimbursementAmount,
        otherDeductionAmount,
        shiftAllowancePay: Number(slip.shift_allowance_pay || 0),
        shiftAllowanceDays: Number(slip.shift_allowance_days || 0),
        statutoryMode: req.features.payrollMode,
        companyPfBasis: pfPolicy.calculationBasis,
        companyPfWageCeiling: pfPolicy.wageCeiling,
        approvedTaxDeclaration: taxCtx.approvedTaxDeclaration,
        ytdTaxableEarnings: taxCtx.ytdTaxableEarnings,
        ytdTdsPaid: taxCtx.ytdTdsPaid,
        ytdMonthsPaid: taxCtx.ytdMonthsPaid,
        remainingMonthsInFy: taxCtx.fy.remainingMonthsInFy,
        fyLabel: taxCtx.fy.fyLabel,
        ptSlabs,
        employeeStateCode: snap.siteState || lwfConfig?.state_code || null,
        ptCategory: snap.ptCategory,
        lwfConfig: welfareForSite(lwfConfig,await loadPayrollStateRules(q,c),snap.siteState),
      });

      await q(
        `UPDATE payslips SET
          status=?,bonus_amount=?,reimbursement_amount=?,other_deduction_amount=?,adjustment_note=?,
          earnings_json=?,deductions_json=?,employer_contrib_json=?,
          gross_earnings=?,overtime_pay=?,encashment_pay=?,arrears_pay=?,
          total_earnings=?,total_deductions=?,total_employer_contrib=?,net_pay=?,
          tax_breakdown_json=?,ot_breakdown_json=?,updated_at=?
         WHERE id=? AND company_id=?`,
        [
          nextStatus, bonusAmount, reimbursementAmount, otherDeductionAmount, adjustmentNote || null,
          JSON.stringify(calc.earnings), JSON.stringify(calc.deductions), JSON.stringify(calc.employerContributions),
          calc.grossEarnings, calc.overtimePay, calc.encashmentPay, calc.arrearsPay,
          calc.totalEarnings, calc.totalDeductions, calc.totalEmployerContrib, calc.netPay,
          JSON.stringify(calc.taxBreakdown), JSON.stringify(calc.otBreakdown),
          new Date().toISOString(), payslipId, c,
        ]
      );

      await recalcRunTotals(q, c, runId);
      await audit(q, req.user, 'payslip.adjusted', payslipId);
    });
    res.status(204).end();
  }));

  async function evaluatePayrollGovernanceGates(q, companyId, run) {
    const blockers = [];

    // Gate 1: Linked payroll_period_drafts must exist and be Sealed
    const drafts = run.draft_id
      ? await q(
          `SELECT d.id, d.period, d.status AS draft_status, r.state AS recon_state
           FROM payroll_period_drafts d
           LEFT JOIN payroll_reconciliation r ON r.draft_id=d.id AND r.company_id=d.company_id
           WHERE d.id=? AND d.company_id=?`,
          [run.draft_id, companyId]
        )
      : await q(
          `SELECT d.id, d.period, d.status AS draft_status, r.state AS recon_state
           FROM payroll_period_drafts d
           LEFT JOIN payroll_reconciliation r ON r.draft_id=d.id AND r.company_id=d.company_id
           WHERE d.company_id=? AND d.period=? LIMIT 1`,
          [companyId, run.period]
        );

    const draft = drafts[0] || null;
    const isSealed = Boolean(draft && (draft.draft_status === 'Sealed' || draft.recon_state === 'Sealed'));
    if (!draft) {
      blockers.push(`No attendance reconciliation draft exists for period ${run.period}. Create, reconcile, and seal the attendance draft before approving or publishing payroll.`);
    } else if (!isSealed) {
      const currentState = draft.recon_state || draft.draft_status || 'Open';
      blockers.push(`Payroll period ${run.period} is not sealed (current status: ${currentState}). Seal the payroll reconciliation period first.`);
    }

    // Load active payslips in this run for site sign-off & variance blocker verification
    const runSlips = await q(
      `SELECT id, employee_id, status, arrears_days, earnings_json, total_earnings, total_deductions, net_pay, adjustment_note, bank_snapshot_json, deductions_json
       FROM payslips WHERE company_id=? AND payroll_run_id=? AND status!='Hold'`,
      [companyId, run.id]
    );

    const expected = await arrearsByEmployee(q, companyId, draft?.id, blockers);
    for (const slip of runSlips) {
      const delta = expected.get(slip.employee_id);
      const earnings = safeJson(slip.earnings_json, []);
      const minutes = earnings.find(row => row.code === 'OT_ARREARS')?.minutes ?? 0;
      if (Number(slip.arrears_days || 0) !== (delta?.arrearsDays ?? 0) ||
          minutes !== (delta?.arrearsOvertimeMinutes ?? 0) ||
          (delta?.arrearsDays && !earnings.some(row => row.code === 'ARREARS'))) {
        blockers.push('Approved arrears differ from payslips. Sync attendance before approving or publishing.');
        break;
      }
    }

    // Gate 2: Required payroll_site_signoffs for all sites represented in this run
    if (draft) {
      const policyRows = await q(
        'SELECT draft_id FROM payroll_site_signoff_policies WHERE company_id=? AND draft_id=?',
        [companyId, draft.id]
      );
      if (policyRows.length) {
        const requiredSites = new Map();
        for (const s of runSlips) {
          const snap = safeJson(s.bank_snapshot_json, {});
          if (snap.siteId) requiredSites.set(snap.siteId, snap.siteName || snap.siteId);
        }
        if (requiredSites.size > 0) {
          const signedRows = await q(
            `SELECT DISTINCT s.site_id FROM payroll_site_signoffs s
             WHERE s.company_id=? AND s.draft_id=?
               AND NOT EXISTS (SELECT 1 FROM payroll_site_signoff_withdrawals w WHERE w.signoff_id=s.id AND w.company_id=s.company_id)`,
            [companyId, draft.id]
          );
          const signedSet = new Set(signedRows.map((x) => x.site_id));
          const missingSites = [...requiredSites.entries()]
            .filter(([siteId]) => !signedSet.has(siteId))
            .map(([, name]) => name);
          if (missingSites.length) {
            blockers.push(`Required site sign-off is missing for: ${missingSites.join(', ')}.`);
          }
        }
      }
    }

    // Gate 3: Unresolved high-severity variance & compliance blockers
    const prevRuns = await q(
      "SELECT id FROM payroll_runs WHERE company_id=? AND period<? AND status='Published' ORDER BY period DESC LIMIT 1",
      [companyId, run.period]
    );
    const prevNetMap = new Map();
    if (prevRuns.length) {
      const prevSlips = await q(
        "SELECT employee_id, net_pay FROM payslips WHERE company_id=? AND payroll_run_id=? AND status!='Hold'",
        [companyId, prevRuns[0].id]
      );
      for (const ps of prevSlips) prevNetMap.set(ps.employee_id, ps.net_pay ?? 0);
    }

    const highSeverityIssues = [];
    for (const s of runSlips) {
      const snap = safeJson(s.bank_snapshot_json, {});
      const label = snap.displayName || snap.employeeNumber || s.employee_id;
      const deds = safeJson(s.deductions_json, []);
      const tdsAmt = addExact(deds.filter((x) => x.code === 'TDS' || x.code === 'RETRO_TDS').map(x => x.amount ?? 0));

      if (decimalToNumberExact(s.total_deductions ?? 0) > decimalToNumberExact(s.total_earnings ?? 0)) {
        highSeverityIssues.push(`${label}: deductions exceed earnings`);
      }
      if (tdsAmt > 0 && !String(snap.panNumber || '').trim()) {
        highSeverityIssues.push(`${label}: missing PAN for TDS deduction`);
      }
      const prevNet = prevNetMap.get(s.employee_id);
      if (prevNet != null && !String(s.adjustment_note || '').trim()) {
        const variance = netPayVariance(s.net_pay ?? 0, prevNet);
        if (variance?.exceedsThreshold) {
          highSeverityIssues.push(`${label}: ${variance.percent}% net pay variance vs prior run (add adjustment note or resolve)`);
        }
      }
    }
    if (highSeverityIssues.length) {
      const preview = highSeverityIssues.slice(0, 3).join('; ');
      const extra = highSeverityIssues.length > 3 ? ` (+${highSeverityIssues.length - 3} more)` : '';
      blockers.push(`Unresolved high-severity variance/compliance blockers: ${preview}${extra}.`);
    }

    return { ok: blockers.length === 0, blockers, draftId: draft?.id || null };
  }

  app.post('/api/payroll-runs/:id/status', auth, can('payroll.close'), wrap(async (req, res) => {
    const runId = z.string().uuid().parse(req.params.id);
    const d = z.object({
      status: z.enum(['Draft', 'Approved', 'Published']),
      payDate: isoDate.optional(),
      notes: optText(500),
      overrideReason: z.string().trim().min(10).max(500).optional(),
    }).parse(req.body);

    let publishedPeriod = null;
    let publishedCount = 0;
    await requestScopedDb(db,req.user).transaction(async q => {
      const c = req.user.company_id;
      // Two runs must not both consume the same queued salary arrears.
      await q('UPDATE companies SET name=name WHERE id=?', [c]);
      const runs = await q('SELECT * FROM payroll_runs WHERE id=? AND company_id=?', [runId, c]);
      if (!runs.length) throw fail('Pay run not found.', 404);
      const cur = runs[0];
      let revisionRows;
      const now = new Date().toISOString();

      if (cur.status === 'Published') throw fail('Published pay runs are locked and cannot be altered.', 409);
      if (d.status === 'Published' && cur.status !== 'Approved') {
        throw fail('Approve the pay run before publishing payslips to employees.', 409);
      }

      if (d.status === 'Approved' || d.status === 'Published') {
        revisionRows = await validateRevisionSlips(q, c, cur);
        const [company] = await q('SELECT fy_start_month FROM companies WHERE id=?', [c]);
        const fy = fyContextForPeriod(cur.period, Number(company.fy_start_month) || 4);
        const proofs = await q(
          "SELECT employee_id, id FROM tax_declarations WHERE company_id=? AND status='Approved' AND financial_year IN (?,?,?) ORDER BY reviewed_at DESC, submitted_at DESC",
          [c, fy.fyShort, fy.fyLong, fy.fyLabel]);
        const approved = new Map(proofs.reverse().map(row => [row.employee_id, row.id]));
        const snapshots = await q("SELECT employee_id, tax_breakdown_json FROM payslips WHERE company_id=? AND payroll_run_id=? AND status!='Hold'", [c,runId]);
        if (snapshots.some(s => (safeJson(s.tax_breakdown_json,null)?.declarationId || null) !== (approved.get(s.employee_id) || null))) {
          throw fail('Approved tax declarations changed. Return to draft and sync attendance before closing payroll.', 409);
        }
        const gate = await evaluatePayrollGovernanceGates(q, c, cur);
        if (!gate.ok) {
          const isSuperAdmin = Array.isArray(req.user.roles) && req.user.roles.includes('system_admin');
          if (isSuperAdmin && d.overrideReason) {
            if (db.provider === 'mssql') {
              await recordOverride(q, req.user, runId, d.status, d.overrideReason, gate.blockers);
            } else await audit(
              q,
              req.user,
              'payroll_run.governance_override',
              `${runId}|target=${d.status}|reason=${d.overrideReason}|blockers=${gate.blockers.join(' ; ')}`.slice(0, 500)
            );
          } else {
            throw fail(
              `Cannot transition pay run to ${d.status}: ${gate.blockers.join(' ')}`,
              409
            );
          }
        }
      }

      if (d.status === 'Approved') {
        await q(
          "UPDATE payroll_runs SET status='Approved', approved_by=?, approved_at=?, pay_date=COALESCE(?,pay_date), notes=COALESCE(?,notes), updated_at=? WHERE id=? AND company_id=?",
          [req.user.id, now, d.payDate || null, d.notes || null, now, runId, c]
        );
        await q("UPDATE payslips SET status='Approved', updated_at=? WHERE company_id=? AND payroll_run_id=? AND status='Draft'", [now, c, runId]);
        await audit(q, req.user, 'payroll_run.approved', runId);
      } else if (d.status === 'Published') {
        await q(
          "UPDATE payroll_runs SET status='Published', published_by=?, published_at=?, pay_date=COALESCE(?,pay_date), updated_at=? WHERE id=? AND company_id=?",
          [req.user.id, now, d.payDate || null, now, runId, c]
        );
        await q(
          "UPDATE payslips SET status='Published', published_at=?, updated_at=? WHERE company_id=? AND payroll_run_id=? AND status!='Hold'",
          [now, now, c, runId]
        );
        // Settle approved expense claims and deduct active loan EMIs for published payslips
        const pubSlips = await q(
          "SELECT employee_id FROM payslips WHERE company_id=? AND payroll_run_id=? AND status='Published'",
          [c, runId]
        );
        publishedPeriod = cur.period;
        publishedCount = pubSlips.length;
        for (const ps of pubSlips) {
          await q(
            "UPDATE expense_claims SET status='Paid', paid_in_run_id=? WHERE company_id=? AND employee_id=? AND status='Approved' AND COALESCE(payout_mode,'payroll')='payroll' AND paid_in_run_id IS NULL",
            [runId, c, ps.employee_id]
          );
          for (const row of revisionRows.get(ps.employee_id) ?? []) {
            await q(
              "UPDATE compensation_arrears_queue SET status='Applied', applied_in_run_id=?, applied_at=? WHERE company_id=? AND employee_id=? AND id=? AND status='Queued'",
              [runId, now, c, ps.employee_id, row.id]
            );
          }
          const activeLoans = await q(
            "SELECT id, emi_amount, total_installments, paid_installments, remaining_balance FROM employee_loans WHERE company_id=? AND employee_id=? AND status='Active' AND start_period<=? AND remaining_balance>0",
            [c, ps.employee_id, cur.period]
          );
          for (const loan of activeLoans) {
            const emi = Math.min(decimalToNumberExact(loan.emi_amount ?? 0), decimalToNumberExact(loan.remaining_balance ?? 0));
            const nextRem = Math.max(0, subExact(loan.remaining_balance ?? 0, emi));
            const nextPaid = Number(loan.paid_installments || 0) + 1;
            const nextStatus = nextRem <= 0.01 || nextPaid >= Number(loan.total_installments || 1) ? 'Closed' : 'Active';
            await q(
              'UPDATE employee_loans SET paid_installments=?, remaining_balance=?, status=? WHERE id=? AND company_id=?',
              [nextPaid, nextStatus === 'Closed' ? 0 : nextRem, nextStatus, loan.id, c]
            );
          }
        }
        await audit(q, req.user, 'payroll_run.published', runId);
      } else {
        await q(
          "UPDATE payroll_runs SET status='Draft', approved_by=NULL, approved_at=NULL, updated_at=? WHERE id=? AND company_id=?",
          [now, runId, c]
        );
        await q("UPDATE payslips SET status='Draft', updated_at=? WHERE company_id=? AND payroll_run_id=? AND status='Approved'", [now, c, runId]);
        await audit(q, req.user, 'payroll_run.reopened', runId);
      }
    });
    if (publishedPeriod) {
      triggerTransactionalEvent(requestScopedDb(db,req.user), req.user.company_id, 'payslip_published', {
        tenantId: req.user.tenant_id || req.user.home_company_id || req.user.company_id,
        subject: `Payslips ready for ${publishedPeriod}`,
        summary: `${publishedCount} employee payslip(s) have been published for pay period ${publishedPeriod}.`,
        payload: { runId, period: publishedPeriod, count: publishedCount },
      }).catch(() => {});
    }
    res.status(204).end();
  }));

  async function buildPayslipDocument(q, companyId, slip) {
    const companies = await q('SELECT id,name,legal_code,registration_number,tax_id,address,contact_email,contact_phone,currency,fy_start_month FROM companies WHERE id=?', [companyId]);
    const runs = await q('SELECT id,period,status,pay_date,published_at FROM payroll_runs WHERE id=? AND company_id=?', [slip.payroll_run_id, companyId]);
    const company = companies[0] || {};
    const run = runs[0] || {};
    const fy = financialYearRange(slip.period, Number(company.fy_start_month) || 4);
    const ytdRows = await q(
      `SELECT COALESCE(SUM(total_earnings),0) AS gross, COALESCE(SUM(total_deductions),0) AS ded,
              COALESCE(SUM(net_pay),0) AS net, COALESCE(SUM(total_employer_contrib),0) AS er
       FROM payslips
       WHERE company_id=? AND employee_id=? AND period>=? AND period<=? AND status!='Hold'`,
      [companyId, slip.employee_id, fy.fromPeriod, fy.toPeriod]
    );
    const snap = safeJson(slip.bank_snapshot_json, {});
    return {
      id: slip.id,
      period: slip.period,
      status: slip.status,
      payDate: run.pay_date || null,
      publishedAt: slip.published_at || run.published_at || null,
      currency: slip.currency || company.currency || 'INR',
      company: {
        name: company.name || '',
        legalCode: company.legal_code || '',
        registrationNumber: company.registration_number || '',
        taxId: company.tax_id || '',
        address: company.address || '',
        contactEmail: company.contact_email || '',
        contactPhone: company.contact_phone || '',
      },
      employee: {
        id: slip.employee_id,
        employeeNumber: snap.employeeNumber || '',
        displayName: snap.displayName || '',
        email: snap.email || '',
        hireDate: snap.hireDate || null,
        siteName: snap.siteName || 'Unassigned',
        departmentName: snap.departmentName || '—',
        designationName: snap.designationName || '—',
        bankName: snap.bankName || '—',
        bankAccountMasked: maskAccount(snap.bankAccountNo) || '—',
        bankIfsc: snap.bankIfsc || '—',
        panNumber: snap.panNumber || '—',
        uanNumber: snap.uanNumber || '—',
        pfNumber: snap.pfNumber || '—',
        esiNumber: snap.esiNumber || '—',
        taxRegime: snap.taxRegime || 'new',
      },
      attendance: {
        calendarDays: Number(slip.calendar_days),
        payableDays: Number(slip.payable_days),
        lopDays: Number(slip.lop_days),
        overtimeMinutes: Number(slip.overtime_minutes),
        arrearsDays: Number(slip.arrears_days),
        encashmentDays: Number(slip.encashment_days),
        shiftAllowanceDays: Number(slip.shift_allowance_days || 0),
      },
      earnings: safeJson(slip.earnings_json, []),
      deductions: safeJson(slip.deductions_json, []),
      employerContributions: safeJson(slip.employer_contrib_json, []),
      taxBreakdown: safeJson(slip.tax_breakdown_json, null),
      otBreakdown: safeJson(slip.ot_breakdown_json, []),
      totals: {
        annualCtc: Number(slip.annual_ctc),
        monthlyCtc: Number(slip.monthly_ctc),
        grossEarnings: Number(slip.gross_earnings),
        shiftAllowancePay: Number(slip.shift_allowance_pay || 0),
        totalEarnings: Number(slip.total_earnings),
        totalDeductions: Number(slip.total_deductions),
        totalEmployerContrib: Number(slip.total_employer_contrib),
        netPay: Number(slip.net_pay),
      },
      adjustmentNote: slip.adjustment_note || '',
      ytd: {
        fyLabel: fy.fyLabel,
        totalEarnings: round2(ytdRows[0]?.gross || 0),
        totalDeductions: round2(ytdRows[0]?.ded || 0),
        netPay: round2(ytdRows[0]?.net || 0),
        employerContrib: round2(ytdRows[0]?.er || 0),
      },
    };
  }

  app.get('/api/payroll-runs/:id/payslips/:payslipId', auth, can('payroll.read'), wrap(async (req, res) => {
    const runId = z.string().uuid().parse(req.params.id);
    const payslipId = z.string().uuid().parse(req.params.payslipId);
    const slips = await requestScopedDb(db,req.user).query(
      'SELECT * FROM payslips WHERE id=? AND payroll_run_id=? AND company_id=?',
      [payslipId, runId, req.user.company_id]
    );
    if (!slips.length) throw fail('Payslip not found.', 404);
    res.json(await buildPayslipDocument(requestScopedDb(db,req.user).query, req.user.company_id, slips[0]));
  }));

  // ==================== 6. PAYROLL REGISTER, BANK & STATUTORY EXPORTS ====================
  app.get('/api/payroll-runs/:id/register.csv', auth, can('payroll.read'), wrap(async (req, res) => {
    const runId = z.string().uuid().parse(req.params.id);
    const c = req.user.company_id;
    const runs = await requestScopedDb(db,req.user).query('SELECT period FROM payroll_runs WHERE id=? AND company_id=?', [runId, c]);
    if (!runs.length) throw fail('Pay run not found.', 404);
    const slips = await requestScopedDb(db,req.user).query('SELECT * FROM payslips WHERE company_id=? AND payroll_run_id=?', [c, runId]);
    const header = [
      'Period', 'Employee Code', 'Employee Name', 'Site', 'Department', 'Status',
      'Calendar Days', 'Payable Days', 'LOP Days', 'Annual CTC', 'Gross Earnings',
      'OT Pay', 'Arrears Pay', 'Encashment Pay', 'Bonus', 'Reimbursement', 'Total Earnings',
      'Employee PF', 'Employee ESI', 'Professional Tax', 'Income Tax (TDS)', 'Other Deductions',
      'Total Deductions', 'Employer PF/ESI', 'Net Pay',
    ];
    const lines = [header];
    for (const p of slips) {
      const snap = safeJson(p.bank_snapshot_json, {});
      const deds = safeJson(p.deductions_json, []);
      const dedVal = code => deds.find(x => x.code === code)?.amount || 0;
      lines.push([
        p.period, snap.employeeNumber || '', snap.displayName || '', snap.siteName || '', snap.departmentName || '', p.status,
        Number(p.calendar_days), Number(p.payable_days), Number(p.lop_days), Number(p.annual_ctc), Number(p.gross_earnings),
        Number(p.overtime_pay), Number(p.arrears_pay), Number(p.encashment_pay), Number(p.bonus_amount), Number(p.reimbursement_amount), Number(p.total_earnings),
        dedVal('PF_EE'), dedVal('ESI_EE'), dedVal('PT'), dedVal('TDS'),
        subExact(p.total_deductions, addExact(['PF_EE','ESI_EE','PT','TDS'].map(dedVal))),
        Number(p.total_deductions), Number(p.total_employer_contrib), Number(p.net_pay),
      ]);
    }
    await requestScopedDb(db,req.user).transaction(async q => audit(q, req.user, 'payroll_run.register_exported', runId));
    res.type('text/csv').set('Content-Disposition', `attachment; filename="payroll-register-${runs[0].period}.csv"`).send(lines.map(r => r.map(csvCell).join(',')).join('\r\n') + '\r\n');
  }));

  app.get('/api/payroll-runs/:id/bank-file.csv', auth, can('payroll.close'), wrap(async (req, res) => {
    const runId = z.string().uuid().parse(req.params.id);
    const c = req.user.company_id;
    const runs = await requestScopedDb(db,req.user).query('SELECT period,pay_date,status,total_net_pay FROM payroll_runs WHERE id=? AND company_id=?', [runId, c]);
    if (!runs.length) throw fail('Pay run not found.', 404);
    const slips = await requestScopedDb(db,req.user).query("SELECT * FROM payslips WHERE company_id=? AND payroll_run_id=? AND status!='Hold'", [c, runId]);
    const lines = [['Transfer Type', 'Employee Code', 'Beneficiary Name', 'Bank Name', 'Account Number', 'IFSC Code', 'Currency', 'Net Payable Amount', 'Value Date', 'Narration']];
    const preview = runs[0].status === 'Draft';
    const payments = snapshotRows(slips);
    for (const p of preview ? payments : payoutRows(runs[0], payments)) {
      if (bankExportAmount(p.net_pay) === '0.00') continue;
      const snap = safeJson(p.bank_snapshot_json, {});
      lines.push([
        preview ? 'DRAFT PREVIEW' : 'NEFT', p.employee_number, p.display_name, p.bank_name,
        preview ? maskAccount(p.bank_account_no) : p.bank_account_no, p.bank_ifsc, p.currency || 'INR', bankExportAmount(p.net_pay),
        runs[0].pay_date || '', `SALARY ${runs[0].period} ${snap.employeeNumber || ''}`.trim(),
      ]);
    }
    await requestScopedDb(db,req.user).transaction(async q => audit(q, req.user, 'payroll_run.bank_file_exported', runId));
    res.type('text/csv').set('Content-Disposition', `attachment; filename="${preview?'draft-preview':'bank-payout'}-${runs[0].period}.csv"`).send(lines.map(r => r.map(csvCell).join(',')).join('\r\n') + '\r\n');
  }));

  app.get('/api/payroll-runs/:id/statutory.csv', auth, can('payroll.read'), wrap(async (req, res) => {
    const runId = z.string().uuid().parse(req.params.id);
    const c = req.user.company_id;
    const runs = await requestScopedDb(db,req.user).query('SELECT period FROM payroll_runs WHERE id=? AND company_id=?', [runId, c]);
    if (!runs.length) throw fail('Pay run not found.', 404);
    const slips = await requestScopedDb(db,req.user).query("SELECT * FROM payslips WHERE company_id=? AND payroll_run_id=? AND status!='Hold'", [c, runId]);
    const lines = [['Period', 'Employee Code', 'Employee Name', 'PAN', 'UAN', 'Gross Wages', 'Employee PF', 'Employer PF', 'Total PF', 'Employee ESI', 'Employer ESI', 'Professional Tax', 'Income Tax (TDS)']];
    for (const p of slips) {
      const snap = safeJson(p.bank_snapshot_json, {});
      const deds = safeJson(p.deductions_json, []);
      const ers = safeJson(p.employer_contrib_json, []);
      const pfEe = deds.find(x => x.code === 'PF_EE')?.amount || 0;
      const pfEr = ers.find(x => x.code === 'PF_ER')?.amount || 0;
      const esiEe = deds.find(x => x.code === 'ESI_EE')?.amount || 0;
      const esiEr = ers.find(x => x.code === 'ESI_ER')?.amount || 0;
      const pt = deds.find(x => x.code === 'PT')?.amount || 0;
      const tds = deds.find(x => x.code === 'TDS')?.amount || 0;
      lines.push([
        p.period, snap.employeeNumber || '', snap.displayName || '', snap.panNumber || '', snap.uanNumber || '',
        Number(p.total_earnings), pfEe, pfEr, round2(pfEe + pfEr), esiEe, esiEr, pt, tds,
      ]);
    }
    await requestScopedDb(db,req.user).transaction(async q => audit(q, req.user, 'payroll_run.statutory_exported', runId));
    res.type('text/csv').set('Content-Disposition', `attachment; filename="statutory-summary-${runs[0].period}.csv"`).send(lines.map(r => r.map(csvCell).join(',')).join('\r\n') + '\r\n');
  }));

  // ==================== 7. EMPLOYEE SELF-SERVICE (STRICTLY OWN RECORDS) ====================
  app.get('/api/self/compensation', auth, wrap(async (req, res) => {
    const c = req.user.company_id;
    const me = await linkedEmployee(requestScopedDb(db,req.user).query, req.user);
    // Strictly returns Active and Superseded published salary structures only — never draft/pending revisions.
    const [rows, publishedRevs, pfPolicy] = await Promise.all([
      requestScopedDb(db,req.user).query(
        `SELECT es.*, t.name AS template_name
         FROM employee_salary_structures es
         LEFT JOIN salary_templates t ON t.id=es.template_id AND t.company_id=es.company_id
         WHERE es.company_id=? AND es.employee_id=? AND es.status IN ('Active','Superseded')
         ORDER BY es.effective_from DESC, es.created_at DESC`,
        [c, me.id]
      ),
      requestScopedDb(db,req.user).query(
        "SELECT id, new_structure_id, increment_pct, revision_reason, letter_doc_id, published_at FROM compensation_revisions WHERE company_id=? AND employee_id=? AND status='Published'",
        [c, me.id]
      ),
      loadCompanyPfPolicy(requestScopedDb(db,req.user).query, c),
    ]);
    const active = rows.find(r => r.status === 'Active') || rows[0] || null;
    if (!active) return res.json({ configured: false, current: null, history: [] });

    const revByStruct = new Map();
    for (const rv of publishedRevs) {
      if (rv.new_structure_id) revByStruct.set(rv.new_structure_id, rv);
    }

    const preview = computeStructureBreakdown({
      annualCtc: Number(active.annual_ctc),
      components: safeJson(active.components_json, DEFAULT_TEMPLATE_COMPONENTS),
      pfEnabled: Number(active.pf_enabled) === 1,
      pfCapped: Number(active.pf_capped) === 1,
      pfBasis: active.pf_basis || 'inherit',
      companyPfBasis: pfPolicy.calculationBasis,
      companyPfWageCeiling: pfPolicy.wageCeiling,
      esiEnabled: Number(active.esi_enabled) === 1,
      ptEnabled: Number(active.pt_enabled) === 1,
      taxRegime: active.tax_regime || 'new',
      monthlyTdsOverride: active.monthly_tds_override !== null ? Number(active.monthly_tds_override) : null,
      statutoryMode: req.features.payrollMode,
    });

    // Compute hike % for each history entry (rows are sorted newest -> oldest)
    const history = rows.map((r, idx) => {
      const linkedRev = revByStruct.get(r.id) || null;
      const prevRow = rows[idx + 1] || null;
      let hikePct = linkedRev ? Number(linkedRev.increment_pct) : null;
      if (hikePct === null && prevRow && Number(prevRow.annual_ctc) > 0) {
        hikePct = round2(((Number(r.annual_ctc) - Number(prevRow.annual_ctc)) / Number(prevRow.annual_ctc)) * 100);
      }
      return {
        id: r.id,
        revisionId: linkedRev?.id || null,
        letterDocId: linkedRev?.letter_doc_id || null,
        effectiveFrom: r.effective_from,
        effectiveTo: r.effective_to,
        annualCtc: Number(r.annual_ctc),
        monthlyGross: Number(r.monthly_gross),
        currency: r.currency || 'INR',
        hikePct,
        status: r.status,
        revisionReason: linkedRev?.revision_reason || r.revision_reason || 'Compensation structure',
      };
    });

    res.json({
      configured: true,
      payrollMode: req.features.payrollMode,
      current: {
        id: active.id,
        templateName: active.template_name || 'Standard Structure',
        effectiveFrom: active.effective_from,
        currency: active.currency || 'INR',
        annualCtc: Number(active.annual_ctc),
        monthlyGross: Number(active.monthly_gross),
        taxRegime: active.tax_regime || 'new',
        pfEnabled: Number(active.pf_enabled) === 1,
        esiEnabled: Number(active.esi_enabled) === 1,
        ptEnabled: Number(active.pt_enabled) === 1,
        bankName: active.bank_name || '—',
        bankAccountMasked: maskAccount(active.bank_account_no) || '—',
        bankIfsc: active.bank_ifsc || '—',
        panNumber: active.pan_number || '—',
        uanNumber: active.uan_number || '—',
        breakdown: preview,
      },
      history,
    });
  }));

  app.get('/api/self/payslips', auth, wrap(async (req, res) => {
    const c = req.user.company_id;
    const me = await linkedEmployee(requestScopedDb(db,req.user).query, req.user);
    const comp = await requestScopedDb(db,req.user).query('SELECT currency,fy_start_month FROM companies WHERE id=?', [c]);
    const fyStart = Number(comp[0]?.fy_start_month) || 4;
    const slips = await requestScopedDb(db,req.user).query(
      `SELECT p.*, r.pay_date
       FROM payslips p
       JOIN payroll_runs r ON r.id=p.payroll_run_id AND r.company_id=p.company_id
       WHERE p.company_id=? AND p.employee_id=? AND p.status='Published'
       ORDER BY p.period DESC`,
      [c, me.id]
    );
    const latestPeriod = slips[0]?.period || new Date().toISOString().slice(0, 7);
    const fy = financialYearRange(latestPeriod, fyStart);
    const fySlips = slips.filter(s => s.period >= fy.fromPeriod && s.period <= fy.toPeriod);

    res.json({
      currency: comp[0]?.currency || 'INR',
      fyStartMonth: fyStart,
      ytd: {
        fyLabel: fy.fyLabel,
        monthsCount: fySlips.length,
        totalEarnings: round2(fySlips.reduce((s, x) => s + Number(x.total_earnings), 0)),
        totalDeductions: round2(fySlips.reduce((s, x) => s + Number(x.total_deductions), 0)),
        netPay: round2(fySlips.reduce((s, x) => s + Number(x.net_pay), 0)),
        employerContrib: round2(fySlips.reduce((s, x) => s + Number(x.total_employer_contrib), 0)),
      },
      payslips: slips.map(p => ({
        id: p.id,
        period: p.period,
        payDate: p.pay_date,
        publishedAt: p.published_at,
        currency: p.currency,
        calendarDays: Number(p.calendar_days),
        payableDays: Number(p.payable_days),
        lopDays: Number(p.lop_days),
        grossEarnings: Number(p.gross_earnings),
        totalEarnings: Number(p.total_earnings),
        totalDeductions: Number(p.total_deductions),
        totalEmployerContrib: Number(p.total_employer_contrib),
        netPay: Number(p.net_pay),
      })),
    });
  }));

  app.get('/api/self/payslips/:id', auth, wrap(async (req, res) => {
    const id = z.string().uuid().parse(req.params.id);
    const c = req.user.company_id;
    const me = await linkedEmployee(requestScopedDb(db,req.user).query, req.user);
    const slips = await requestScopedDb(db,req.user).query(
      "SELECT * FROM payslips WHERE id=? AND company_id=? AND employee_id=? AND status='Published'",
      [id, c, me.id]
    );
    if (!slips.length) throw fail('Payslip not found.', 404);
    res.json(await buildPayslipDocument(requestScopedDb(db,req.user).query, c, slips[0]));
  }));
}
