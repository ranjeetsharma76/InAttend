-- Migration 0087: Covering range index on employments (PostgreSQL pair).
CREATE INDEX IF NOT EXISTS idx_employments_company_emp_dates
  ON public.employments (company_id, employee_id, start_date, end_date);
