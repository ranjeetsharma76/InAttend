// Shared SQLite expression for a single sealed period and punch. Inputs are trusted SQL expressions.
// A matching capture window belongs to its shift date, including overnight shifts. Otherwise use
// the employee's effective site and historical zone; ambiguous or missing assignments fail closed.
export function sealedTimeMatch(company,employee,instant,activeOnly=false){
 const zone='COALESCE(z.time_zone,s.time_zone)',day=`inattend_local_day(${instant},${zone})`;
 const candidates=`SELECT ${day} AS local_day FROM employee_assignments a JOIN sites s ON s.id=a.site_id AND s.company_id=a.company_id LEFT JOIN site_time_zones z ON z.site_id=s.id AND z.company_id=s.company_id WHERE a.company_id=${company} AND a.employee_id=${employee} AND ${day} IS NOT NULL AND a.effective_from<=${day} AND (a.effective_to IS NULL OR a.effective_to>=${day}) AND (z.id IS NULL OR (z.effective_from<=${day} AND NOT EXISTS (SELECT 1 FROM site_time_zones later WHERE later.site_id=s.id AND later.company_id=s.company_id AND later.effective_from>z.effective_from AND later.effective_from<=${day})))`;
 const shift=`SELECT r.shift_date FROM ${activeOnly?'active_shift_rosters':'shift_rosters'} r WHERE r.company_id=${company} AND r.employee_id=${employee} AND r.capture_start<=${instant} AND r.capture_end>${instant}`;
 return `(EXISTS (SELECT 1 FROM (${shift}) w WHERE substr(w.shift_date,1,7)=d.period) OR ((SELECT COUNT(*) FROM (${shift}))=0 AND ((SELECT COUNT(*) FROM (${candidates}))=1 AND EXISTS (SELECT 1 FROM (${candidates}) v WHERE substr(v.local_day,1,7)=d.period) OR (SELECT COUNT(*) FROM (${candidates}))<>1 AND d.period||'-01'<=date(${instant},'+2 days') AND date(d.period||'-01','+1 month')>date(${instant},'-2 days'))))`;
}
export async function punchMatchesPeriod(q,company,employee,instant,targetPeriod){
 const shifts=await q('SELECT shift_date FROM active_shift_rosters WHERE company_id=? AND employee_id=? AND capture_start<=? AND capture_end>?',[company,employee,instant,instant]);
 if(shifts.length)return shifts.some(r=>r.shift_date.slice(0,7)===targetPeriod);
 const timestamp=Date.parse(instant);if(!Number.isFinite(timestamp))return true;
 const rows=await q('SELECT a.site_id,a.effective_from,a.effective_to,s.time_zone FROM employee_assignments a JOIN sites s ON s.id=a.site_id AND s.company_id=a.company_id WHERE a.company_id=? AND a.employee_id=?',[company,employee]);
 const zones=await q('SELECT site_id,time_zone,effective_from FROM site_time_zones WHERE company_id=?',[company]);
 const candidates=[];
 for(const a of rows){const history=zones.filter(z=>z.site_id===a.site_id);for(const z of [{time_zone:a.time_zone,effective_from:null},...history]){let day;try{day=new Intl.DateTimeFormat('en-CA',{timeZone:z.time_zone,year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(timestamp))}catch{continue}if(a.effective_from>day||(a.effective_to&&a.effective_to<day)||(z.effective_from&&z.effective_from>day))continue;if(history.some(l=>(!z.effective_from||l.effective_from>z.effective_from)&&l.effective_from<=day))continue;candidates.push(day)}}
 if(candidates.length===1)return candidates[0].slice(0,7)===targetPeriod;
 const from=new Date(timestamp-2*86400000).toISOString().slice(0,10),to=new Date(timestamp+2*86400000).toISOString().slice(0,10);
 const [year,month]=targetPeriod.split('-').map(Number),next=new Date(Date.UTC(year,month,1)).toISOString().slice(0,10);
 return targetPeriod+'-01'<=to&&next>from;
}
export async function sealedPeriodForPunch(q,company,employee,instant){
 const sealed=await q("SELECT d.period FROM payroll_period_drafts d JOIN payroll_reconciliation p ON p.draft_id=d.id AND p.company_id=d.company_id AND p.state='Sealed' WHERE d.company_id=?",[company]);
 if(!sealed.length)return null;
 for(const row of sealed)if(await punchMatchesPeriod(q,company,employee,instant,row.period))return row.period;
 return null;
}
