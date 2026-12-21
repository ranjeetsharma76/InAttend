import { randomUUID } from 'node:crypto';
import { addExact, subExact, mulExact, percentOfExact, round0Exact, decimalToNumberExact } from '../shared/finance/exactDecimal.js';

/**
 * Shared statutory helpers for Phase 1 payroll & compliance engine:
 * - State-wise Professional Tax (PT) slabs (with month-specific overrides like MH Feb ₹300)
 * - State-wise Labour Welfare Fund (LWF) contribution month evaluation
 * - Financial Year (FY) window + remaining-month projection
 * - Annual income tax computation with approved Chapter VI-A / HRA / NPS / Home Loan proofs
 */

export const DEFAULT_PT_SLABS = [
  // Maharashtra (MH): Rs 200/mo above 10,000, Rs 300 in February (month 2)
  { state_code: 'MH', min_gross: 0, max_gross: 7500, specific_month: null, tax_amount: 0 },
  { state_code: 'MH', min_gross: 7501, max_gross: 10000, specific_month: null, tax_amount: 175 },
  { state_code: 'MH', min_gross: 10001, max_gross: null, specific_month: 2, tax_amount: 300 },
  { state_code: 'MH', min_gross: 10001, max_gross: null, specific_month: null, tax_amount: 200 },
  // Karnataka (KA): Rs 200/mo for gross >= 25,000
  { state_code: 'KA', min_gross: 0, max_gross: 24999, specific_month: null, tax_amount: 0 },
  { state_code: 'KA', min_gross: 25000, max_gross: null, specific_month: null, tax_amount: 200 },
  // Tamil Nadu (TN): monthly equivalent slabs
  { state_code: 'TN', min_gross: 0, max_gross: 20999, specific_month: null, tax_amount: 0 },
  { state_code: 'TN', min_gross: 21000, max_gross: null, specific_month: null, tax_amount: 208 },
  // Gujarat (GJ): Rs 200/mo for gross >= 12,000
  { state_code: 'GJ', min_gross: 0, max_gross: 11999, specific_month: null, tax_amount: 0 },
  { state_code: 'GJ', min_gross: 12000, max_gross: null, specific_month: null, tax_amount: 200 },
  // Telangana (TS) / Andhra Pradesh (AP)
  { state_code: 'TS', min_gross: 0, max_gross: 15000, specific_month: null, tax_amount: 0 },
  { state_code: 'TS', min_gross: 15001, max_gross: 20000, specific_month: null, tax_amount: 150 },
  { state_code: 'TS', min_gross: 20001, max_gross: null, specific_month: null, tax_amount: 200 },
  // West Bengal (WB)
  { state_code: 'WB', min_gross: 0, max_gross: 10000, specific_month: null, tax_amount: 0 },
  { state_code: 'WB', min_gross: 10001, max_gross: 15000, specific_month: null, tax_amount: 110 },
  { state_code: 'WB', min_gross: 15001, max_gross: 25000, specific_month: null, tax_amount: 130 },
  { state_code: 'WB', min_gross: 25001, max_gross: 40000, specific_month: null, tax_amount: 150 },
  { state_code: 'WB', min_gross: 40001, max_gross: null, specific_month: null, tax_amount: 200 },
  // Delhi (DL): No PT
  { state_code: 'DL', min_gross: 0, max_gross: null, specific_month: null, tax_amount: 0 },
  // Default fallback slab
  { state_code: 'DEFAULT', min_gross: 0, max_gross: 14999, specific_month: null, tax_amount: 0 },
  { state_code: 'DEFAULT', min_gross: 15000, max_gross: null, specific_month: null, tax_amount: 200 },
];

const STATE_NAME_MAP = {
  MAHARASHTRA: 'MH',
  MH: 'MH',
  KARNATAKA: 'KA',
  KA: 'KA',
  'TAMIL NADU': 'TN',
  TAMILNADU: 'TN',
  TN: 'TN',
  GUJARAT: 'GJ',
  GJ: 'GJ',
  TELANGANA: 'TS',
  TS: 'TS',
  TG: 'TS',
  'WEST BENGAL': 'WB',
  WESTBENGAL: 'WB',
  WB: 'WB',
  DELHI: 'DL',
  'NEW DELHI': 'DL',
  DL: 'DL',
  'ANDHRA PRADESH': 'AP',
  AP: 'AP',
  HARYANA: 'HR',
  HR: 'HR',
  'UTTAR PRADESH': 'UP',
  UP: 'UP',
  RAJASTHAN: 'RJ',
  RJ: 'RJ',
  KERALA: 'KL',
  KL: 'KL',
  'MADHYA PRADESH': 'MP',
  MP: 'MP',
  PUNJAB: 'PB',
  PB: 'PB',
};

export function normalizeStateCode(raw) {
  if (!raw) return 'DEFAULT';
  const cleaned = String(raw).trim().toUpperCase().replace(/[^A-Z\s]/g, '');
  if (!cleaned) return 'DEFAULT';
  if (STATE_NAME_MAP[cleaned]) return STATE_NAME_MAP[cleaned];
  if (cleaned.length === 2) return cleaned;
  return cleaned.slice(0, 10);
}

/**
 * Seeds default Indian PT slabs for a company once (idempotent).
 * Expects `q` to be a query function `(sql, params) => Promise<Array>`.
 */
export async function ensureDefaultPtSlabs(q, companyId, actorId = null) {
  const existing = await q('SELECT COUNT(*) AS n FROM pt_state_slabs WHERE company_id=?', [companyId]);
  if (Number(existing[0]?.n || 0) > 0) return;
  const now = new Date().toISOString();
  for (const s of DEFAULT_PT_SLABS) {
    await q(
      `INSERT INTO pt_state_slabs (id, company_id, state_code, min_gross, max_gross, tax_amount, specific_month, gender_filter, active, updated_by, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'ALL', 1, ?, ?)`,
      [randomUUID(), companyId, s.state_code, s.min_gross, s.max_gross, s.tax_amount, s.specific_month, actorId, now]
    );
  }
}

/**
 * Resolves Professional Tax (PT) using configured state slabs.
 * Month-specific slabs (e.g. Maharashtra February Rs 300) take precedence over generic slabs.
 */
export function resolveProfessionalTax(slabs, { stateCode, monthlyGross, monthNum, ptCategory }) {
  const gross = Math.max(0, decimalToNumberExact(monthlyGross ?? 0));
  if (gross <= 0) return { amount: 0, stateCode: normalizeStateCode(stateCode), matchedSlab: null };

  const code = normalizeStateCode(stateCode);
  const pool = Array.isArray(slabs) && slabs.length > 0 ? slabs : DEFAULT_PT_SLABS;
  const activePool = pool.filter((s) => {
    const flag = s.active !== undefined ? s.active : s.enabled;
    return flag === undefined || Number(flag) !== 0;
  });

  const findForState = (st) => {
    const forState = activePool.filter((s) => normalizeStateCode(s.state_code) === st);
    if (!forState.length) return null;

    const matchesGross = (s) => {
      const minG = decimalToNumberExact(s.min_gross ?? 0);
      const maxG = s.max_gross === null || s.max_gross === undefined ? Infinity : decimalToNumberExact(s.max_gross);
      return gross >= minG && gross <= maxG;
    };

    const candidates = forState.filter(s => matchesGross(s) &&
      (s.specific_month == null || Number(s.specific_month) === Number(monthNum)));
    if (!['M','F'].includes(ptCategory) && candidates.some(s => ['M','F'].includes(s.gender_filter))) {
      throw Object.assign(new Error('Set the employee PT category before calculating this pay band.'), {status:409});
    }
    for (const month of [monthNum,null]) {
      const rows = candidates.filter(s => month == null ? s.specific_month == null : Number(s.specific_month) === Number(month));
      const match = rows.find(s => ptCategory && s.gender_filter === ptCategory) ||
        rows.find(s => !s.gender_filter || s.gender_filter === 'ALL');
      if (match) return match;
    }
    return null;
  };

  let matched = findForState(code);
  let resolvedState = code;
  if (!matched && code !== 'DEFAULT') {
    matched = findForState('DEFAULT');
    resolvedState = 'DEFAULT';
  }
  if (!matched) {
    return { amount: gross >= 15000 ? 200 : 0, stateCode: code, matchedSlab: null };
  }
  const amt = round0Exact(matched.tax_amount ?? matched.pt_amount ?? 0);
  return {
    amount: amt,
    stateCode: resolvedState,
    matchedSlab: {
      stateCode: matched.state_code,
      minGross: decimalToNumberExact(matched.min_gross ?? 0),
      maxGross: matched.max_gross === null || matched.max_gross === undefined ? null : decimalToNumberExact(matched.max_gross),
      specificMonth: matched.specific_month === null || matched.specific_month === undefined ? null : Number(matched.specific_month),
      taxAmount: amt,
    },
  };
}

/**
 * Checks whether a given calendar month (1..12) is an LWF contribution month
 * based on explicit applicable_months CSV (e.g. "6,12") or frequency.
 */
export function isLwfApplicableMonth(lwfCfg, monthNum) {
  if (!lwfCfg) return false;
  if (lwfCfg.enabled !== undefined && Number(lwfCfg.enabled) === 0) return false;
  const m = Number(monthNum || 0);
  if (m < 1 || m > 12) return false;

  const rawMonths = lwfCfg.applicable_months ?? lwfCfg.applicableMonths;
  if (rawMonths && String(rawMonths).trim()) {
    const months = String(rawMonths)
      .split(',')
      .map((x) => Number(x.trim()))
      .filter((n) => n >= 1 && n <= 12);
    if (months.length > 0) return months.includes(m);
  }

  const freq = String(lwfCfg.frequency || 'half_yearly').toLowerCase();
  if (freq === 'monthly') return true;
  if (freq === 'annual') return m === 12;
  // half_yearly default: June (6) and December (12)
  return m === 6 || m === 12;
}

/**
 * Computes Financial Year (FY) boundaries and remaining-month counts for a YYYY-MM payroll period.
 * Default Indian FY starts in April (month 4).
 */
export function fyContextForPeriod(period, fyStartMonth = 4) {
  const m = /^(\d{4})-(\d{2})$/.exec(String(period || ''));
  const startMonth = Math.min(12, Math.max(1, Number(fyStartMonth) || 4));
  if (!m) {
    return {
      year: 2026,
      month: 4,
      fyStartYear: 2026,
      fyEndYear: 2027,
      fyShort: '2026-27',
      fyLong: '2026-2027',
      fyLabel: 'FY 2026-27',
      fromPeriod: '2026-04',
      toPeriod: '2027-03',
      monthIndexInFy: 1,
      remainingMonthsInFy: 12,
    };
  }
  const year = Number(m[1]);
  const month = Number(m[2]);
  const fyStartYear = month >= startMonth ? year : year - 1;
  const fyEndYear = startMonth === 1 ? fyStartYear : fyStartYear + 1;
  const endMonth = startMonth === 1 ? 12 : startMonth - 1;

  const monthIndexInFy = ((month - startMonth + 12) % 12) + 1; // 1..12
  const remainingMonthsInFy = 13 - monthIndexInFy; // 12 down to 1

  const yyEnd = String(fyEndYear).slice(-2);
  return {
    year,
    month,
    fyStartYear,
    fyEndYear,
    fyShort: `${fyStartYear}-${yyEnd}`,
    fyLong: `${fyStartYear}-${fyEndYear}`,
    fyLabel: `FY ${fyStartYear}-${yyEnd}`,
    fromPeriod: `${fyStartYear}-${String(startMonth).padStart(2, '0')}`,
    toPeriod: `${fyEndYear}-${String(endMonth).padStart(2, '0')}`,
    monthIndexInFy,
    remainingMonthsInFy,
  };
}

/**
 * Computes annual Indian income tax (with 4% Health & Education Cess) under New or Old regime,
 * incorporating verified/approved Chapter VI-A, HRA, NPS 80CCD(1B), and Home Loan Section 24(b) proofs.
 */
export function computeAnnualTaxWithProofs({ annualGross, regime = 'new', declaration = null, annualPfEmployee = 0 }) {
  const gross = Math.max(0, decimalToNumberExact(annualGross ?? 0));
  const normRegime = String(regime || 'new').toLowerCase() === 'old' ? 'old' : 'new';

  if (normRegime === 'new') {
    const standardDeduction = 75000;
    const taxableAnnualIncome = Math.max(0, subExact(gross, standardDeduction));
    let tax = 0;
    if (taxableAnnualIncome > 1200000) {
      const slabs = [
        [400000, 0],
        [400000, 0.05],
        [400000, 0.10],
        [400000, 0.15],
        [400000, 0.20],
        [400000, 0.25],
        [Infinity, 0.30],
      ];
      let rem = taxableAnnualIncome;
      for (const [band, rate] of slabs) {
        const take = Math.min(rem, band);
        tax = addExact([tax, mulExact(take, rate, 4)], 4);
        rem = subExact(rem, take, 2);
        if (rem <= 0) break;
      }
      if (tax > subExact(taxableAnnualIncome, 1200000)) {
        tax = Math.max(0, subExact(taxableAnnualIncome, 1200000, 2));
      }
    }
    const baseTax = round0Exact(tax);
    const cess = percentOfExact(tax, 4, 0);
    const annualTax = round0Exact(addExact([tax, cess], 2));
    return {
      regime: 'new',
      standardDeduction,
      approvedDeductions: {
        sec80c: 0,
        sec80d: 0,
        hraAnnual: 0,
        homeLoanInterest: 0,
        nps80ccd: 0,
        otherExemptions: 0,
        total: 0,
      },
      taxableAnnualIncome: round0Exact(taxableAnnualIncome),
      baseTax,
      cess,
      annualTax,
    };
  }

  // Old regime with approved proofs (capped per Indian Income Tax Act)
  const standardDeduction = 50000;
  const raw80c = Math.max(decimalToNumberExact(declaration?.sec_80c ?? 0), decimalToNumberExact(annualPfEmployee ?? 0));
  const sec80c = Math.min(150000, Math.max(0, raw80c));
  const sec80d = Math.min(100000, Math.max(0, decimalToNumberExact(declaration?.sec_80d ?? 0)));
  const hraAnnual = Math.max(0, decimalToNumberExact(declaration?.hra_annual ?? 0));
  const homeLoanInterest = Math.min(200000, Math.max(0, decimalToNumberExact(declaration?.home_loan_interest ?? 0)));
  const nps80ccd = Math.min(50000, Math.max(0, decimalToNumberExact(declaration?.nps_80ccd ?? 0)));
  const otherExemptions = Math.max(0, decimalToNumberExact(declaration?.other_exemptions ?? 0));
  const totalApprovedDeductions = addExact([sec80c, sec80d, hraAnnual, homeLoanInterest, nps80ccd, otherExemptions]);

  const taxableAnnualIncome = Math.max(0, subExact(subExact(gross, standardDeduction), totalApprovedDeductions));
  let tax = 0;
  if (taxableAnnualIncome > 500000) {
    if (taxableAnnualIncome > 250000) tax = addExact([tax, mulExact(Math.min(250000, subExact(taxableAnnualIncome, 250000, 2)), 0.05, 4)], 4);
    if (taxableAnnualIncome > 500000) tax = addExact([tax, mulExact(Math.min(500000, subExact(taxableAnnualIncome, 500000, 2)), 0.20, 4)], 4);
    if (taxableAnnualIncome > 1000000) tax = addExact([tax, mulExact(subExact(taxableAnnualIncome, 1000000, 2), 0.30, 4)], 4);
  }
  const baseTax = round0Exact(tax);
  const cess = percentOfExact(tax, 4, 0);
  const annualTax = round0Exact(addExact([tax, cess], 2));

  return {
    regime: 'old',
    standardDeduction,
    approvedDeductions: {
      sec80c: round0Exact(sec80c),
      sec80d: round0Exact(sec80d),
      hraAnnual: round0Exact(hraAnnual),
      homeLoanInterest: round0Exact(homeLoanInterest),
      nps80ccd: round0Exact(nps80ccd),
      otherExemptions: round0Exact(otherExemptions),
      total: round0Exact(totalApprovedDeductions),
    },
    taxableAnnualIncome: round0Exact(taxableAnnualIncome),
    baseTax,
    cess,
    annualTax,
  };
}
