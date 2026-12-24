import {approvalPage} from './approvalPagination.js';

const expenseMetrics=`COUNT(*) AS total_count,
 SUM(CASE WHEN x.status IN ('Pending','L1 Approved') THEN 1 ELSE 0 END) AS pending_count,
 SUM(CASE WHEN x.status IN ('Pending','L1 Approved') THEN x.amount ELSE 0 END) AS pending_amount,
 SUM(CASE WHEN x.status='Approved' THEN x.amount ELSE 0 END) AS queued_amount,
 SUM(CASE WHEN x.status='Approved' AND COALESCE(x.payout_mode,'payroll')='payroll' THEN 1 ELSE 0 END) AS payroll_count,
 SUM(CASE WHEN x.status='Approved' AND x.payout_mode='off_cycle' THEN 1 ELSE 0 END) AS off_cycle_count,
 SUM(CASE WHEN x.status='Paid' THEN 1 ELSE 0 END) AS paid_count,
 SUM(CASE WHEN x.status='Paid' THEN x.amount ELSE 0 END) AS paid_amount,
 SUM(CASE WHEN x.status IN ('Rejected','Returned') THEN 1 ELSE 0 END) AS disallowed_count,
 SUM(CASE WHEN x.status IN ('Rejected','Returned') THEN x.amount ELSE 0 END) AS disallowed_amount`;
const loanMetrics=`COUNT(*) AS total_count,
 SUM(CASE WHEN l.status='Active' THEN 1 ELSE 0 END) AS active_count,
 SUM(CASE WHEN l.status='Paused' THEN 1 ELSE 0 END) AS paused_count,
 SUM(CASE WHEN l.status IN ('Pending','Manager Approved','HR Approved') THEN 1 ELSE 0 END) AS pending_count,
 SUM(CASE WHEN l.status IN ('Active','Paused') THEN l.remaining_balance ELSE 0 END) AS outstanding,
 SUM(CASE WHEN l.status='Active' THEN CASE WHEN l.emi_amount<l.remaining_balance THEN l.emi_amount ELSE l.remaining_balance END ELSE 0 END) AS next_emi,
 SUM(CASE WHEN l.status<>'Rejected' AND l.principal_amount>l.remaining_balance THEN l.principal_amount-l.remaining_balance ELSE 0 END) AS repaid,
 SUM(CASE WHEN l.status<>'Rejected' THEN 1 ELSE 0 END) AS repaid_count`;

export async function financeApprovalPage(q,params,company,scope,kind,scopeArgs=[]) {
 const expense=kind==='expenses', alias=expense?'x':'l';
 const statuses=expense?['Pending','L1 Approved','Approved','Paid','Returned','Rejected']:['Pending','Manager Approved','HR Approved','Active','Paused','Closed','Rejected'];
 const status=String(params.status||'All'),search=String(params.search||'').trim().toLowerCase();
 if((status!=='All'&&!statuses.includes(status))||search.length>150)throw Object.assign(new Error('Invalid approval filters.'),{status:400});
 const from=expense?'FROM expense_claims x JOIN employees e ON e.id=x.employee_id AND e.company_id=x.company_id':'FROM employee_loans l JOIN employees e ON e.id=l.employee_id AND e.company_id=l.company_id';
 const base=`${alias}.company_id=? AND ${scope}`,baseArgs=[company,...scopeArgs];
 const metrics=(await q(`SELECT ${expense?expenseMetrics:loanMetrics} ${from} WHERE ${base}`,baseArgs))[0];
 let where=base;const args=[...baseArgs];
 if(status!=='All'){where+=` AND ${alias}.status=?`;args.push(status)}
 if(search){const fields=expense?['e.display_name','e.employee_number','x.title','x.merchant','x.category','x.description']:['e.display_name','e.employee_number','l.loan_type','l.reason','l.start_period'];
  where+=` AND (${fields.map(f=>`LOWER(COALESCE(${f},'')) LIKE ?`).join(' OR ')})`;args.push(...fields.map(()=>`%${search}%`));}
 const select=expense?`x.id,x.employee_id,e.employee_number,e.display_name,x.title,x.claim_date,x.category,x.merchant,x.amount,x.currency,x.description,x.receipt_name,CASE WHEN x.receipt_data IS NOT NULL THEN 1 ELSE 0 END AS has_receipt,x.status,x.approval_stage,x.requires_l2,x.l1_approved_at,x.escalated_at,x.manager_note,x.finance_note,x.reviewed_at,x.paid_in_run_id,COALESCE(x.payout_mode,'payroll') AS payout_mode,x.payout_reference,x.disallowed_reason,x.created_at`:'l.*,e.employee_number,e.display_name';
 const managerFlag=`CASE WHEN EXISTS (SELECT 1 FROM reporting_lines rl WHERE rl.company_id=e.company_id AND rl.employee_id=e.id AND rl.manager_employee_id IS NOT NULL) THEN 1 ELSE 0 END AS has_manager`;
 const result=await approvalPage(q,params,{select:select+','+managerFlag,from,where,args,order:`${alias}.created_at DESC,${alias}.id DESC`});
 return {...result,metrics:Object.fromEntries(Object.entries(metrics).map(([k,v])=>[k,Number(v||0)]))};
}
