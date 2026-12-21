import {z} from 'zod';
import {normalizeStateCode} from './statutory-helpers.js';

const schema = z.object({
  ptCategorySlot: z.string().regex(/^cf_(0[1-9]|10)$/).optional(),
  welfare: z.record(z.string().regex(/^[A-Z]{2}$/), z.object({
    employee_contribution: z.number().min(0).max(500),
    employer_contribution: z.number().min(0).max(1500),
    applicable_months: z.string().regex(/^(?:[1-9]|1[0-2])(?:,(?:[1-9]|1[0-2]))*$/),
    frequency: z.enum(['annual','half_yearly','monthly'])
  })).default({})
});

export async function loadPayrollStateRules(q,companyId) {
  const [row] = await q('SELECT data FROM company_settings WHERE company_id=?',[companyId]);
  const rules = row?.data && JSON.parse(row.data)?.payrollStateRules;
  if (!rules) return null;
  const parsed = schema.parse(rules);
  if (parsed.ptCategorySlot) {
    const [def] = await q('SELECT label FROM custom_field_definitions WHERE company_id=? AND slot_key=? AND is_enabled=1',[companyId,parsed.ptCategorySlot]);
    if (def?.label !== 'PT category (M/F)') throw Object.assign(new Error('Review the configured PT category field.'),{status:409});
  }
  return parsed;
}

export function welfareForSite(base,rules,state) {
  if (!rules || !base || !Number(base.enabled)) return base;
  const code = normalizeStateCode(state);
  if (code === normalizeStateCode(base.state_code)) return base;
  const override = rules.welfare[code];
  if (!override) throw Object.assign(new Error('Configure the site state and welfare contributions before payroll.'),{status:409});
  return {...base,...override,state_code:code};
}
