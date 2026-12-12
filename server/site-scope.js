const fail=(message,status)=>Object.assign(new Error(message),{status});
// Expressions are application-owned SQL identifiers, not user input. Mirrors
// assertEmployeeSiteInstant and keeps the site restriction inside the query.
export function siteInstantPredicate(company,employee,instant,scope){
 const marks=scope.map(()=>'?').join(',');
 const shifts=`r.company_id=${company} AND r.employee_id=${employee} AND r.capture_start<=${instant} AND r.capture_end>${instant}`;
 const assign=`a.company_id=${company} AND a.employee_id=${employee} AND a.effective_from<=r.shift_date AND (a.effective_to IS NULL OR a.effective_to>=r.shift_date)`;
 const day=`inattend_local_day(${instant},COALESCE(z.time_zone,s.time_zone))`;
 const candidate=`a.company_id=${company} AND a.employee_id=${employee} AND ${day} IS NOT NULL AND a.effective_from<=${day} AND (a.effective_to IS NULL OR a.effective_to>=${day}) AND (z.id IS NULL OR (z.effective_from<=${day} AND NOT EXISTS (SELECT 1 FROM site_time_zones later WHERE later.site_id=s.id AND later.company_id=s.company_id AND later.effective_from>z.effective_from AND later.effective_from<=${day})))`;
 const local=`employee_assignments a JOIN sites s ON s.id=a.site_id AND s.company_id=a.company_id LEFT JOIN site_time_zones z ON z.site_id=s.id AND z.company_id=s.company_id`;
 return {sql:`((SELECT COUNT(*) FROM shift_rosters r WHERE ${shifts})=1 AND EXISTS (SELECT 1 FROM shift_rosters r WHERE ${shifts} AND (SELECT COUNT(*) FROM employee_assignments a WHERE ${assign})=1 AND EXISTS (SELECT 1 FROM employee_assignments a WHERE ${assign} AND a.site_id IN (${marks})))) OR ((SELECT COUNT(*) FROM shift_rosters r WHERE ${shifts})=0 AND (SELECT COUNT(*) FROM ${local} WHERE ${candidate})=1 AND EXISTS (SELECT 1 FROM ${local} WHERE ${candidate} AND a.site_id IN (${marks})))`,params:[...scope,...scope]};
}
export async function assertDeviceSite(q,company,device,scope){
 const rows=await q('SELECT id,site_id,site_access_from FROM devices WHERE id=? AND company_id=?',[device,company]);
 if(!rows.length||(scope&&(!rows[0].site_id||!scope.includes(rows[0].site_id))))throw fail('Device not found.',404);
 return rows[0];
}
export async function assertDeviceEmployee(q,company,device,employee,instant){
 const row=await assertDeviceSite(q,company,device,null);
 if(row.site_access_from&&instant<row.site_access_from)throw fail('Employee or punch not found.',404);
 if(row.site_id)await assertEmployeeSiteInstant(q,company,employee,instant,[row.site_id]);
}
// Do not apply today's mapping to evidence captured before a reassignment.
export async function assertStableDeviceMapping(q,company,device,code,instant){
 if(!code)return;
 const changes=await q('SELECT id FROM device_mapping_history WHERE company_id=? AND device_id=? AND device_employee_code=? AND old_employee_id IS NOT NULL AND old_employee_id<>new_employee_id AND changed_at>=? LIMIT 1',[company,device,code,instant]);
 if(changes.length)throw fail('Device user mapping changed after the event; manual review required.',409);
}
// Require an unambiguous, authorized assignment for every date. Used inside the
// same write transaction as the protected change; never infer access from a current site.
export async function assertEmployeeSiteRange(q,company,employee,from,to,scope){
 if(!scope)return;
 const start=Date.parse(from+'T00:00:00.000Z'),end=Date.parse(to+'T00:00:00.000Z');
 if(!Number.isFinite(start)||!Number.isFinite(end)||new Date(start).toISOString().slice(0,10)!==from||new Date(end).toISOString().slice(0,10)!==to||end<start||end-start>366*86400000)throw fail('Invalid date range.',400);
 const rows=await q('SELECT site_id,effective_from,effective_to FROM employee_assignments WHERE company_id=? AND employee_id=? AND effective_from<=? AND (effective_to IS NULL OR effective_to>=?)',[company,employee,to,from]);
 for(let n=start;n<=end;n+=86400000){const day=new Date(n).toISOString().slice(0,10),matches=rows.filter(x=>x.effective_from<=day&&(!x.effective_to||x.effective_to>=day));if(matches.length!==1||!scope.includes(matches[0].site_id))throw fail('Employee or date range not found.',404)}
}
export async function assertEmployeeSitePeriod(q,company,employee,period,scope){
 if(!scope)return;
 if(!/^\d{4}-(0[1-9]|1[0-2])$/.test(period))throw fail('Invalid period.',400);
 const end=new Date(Date.UTC(Number(period.slice(0,4)),Number(period.slice(5,7)),0)).toISOString().slice(0,10);
 await assertEmployeeSiteRange(q,company,employee,period+'-01',end,scope);
}

// Resolve a punch against its roster capture window first; otherwise use the
// historical local calendar day. Ambiguous shifts or assignments fail closed.
export async function assertEmployeeSiteInstant(q,company,employee,instant,scope,{useShifts=true}={}){
 if(!scope)return;
 const shifts=useShifts?await q('SELECT shift_date FROM shift_rosters WHERE company_id=? AND employee_id=? AND capture_start<=? AND capture_end>?',[company,employee,instant,instant]):[];
 if(shifts.length>1)throw fail('Employee or punch not found.',404);
 if(shifts.length){await assertEmployeeSiteRange(q,company,employee,shifts[0].shift_date,shifts[0].shift_date,scope);return shifts[0].shift_date}
 const rows=await q(`SELECT a.site_id,inattend_local_day(?,COALESCE(z.time_zone,s.time_zone)) AS local_day FROM employee_assignments a JOIN sites s ON s.id=a.site_id AND s.company_id=a.company_id LEFT JOIN site_time_zones z ON z.site_id=s.id AND z.company_id=s.company_id WHERE a.company_id=? AND a.employee_id=? AND local_day IS NOT NULL AND a.effective_from<=local_day AND (a.effective_to IS NULL OR a.effective_to>=local_day) AND (z.id IS NULL OR (z.effective_from<=local_day AND NOT EXISTS (SELECT 1 FROM site_time_zones later WHERE later.site_id=s.id AND later.company_id=s.company_id AND later.effective_from>z.effective_from AND later.effective_from<=local_day)))`,[instant,company,employee]);
 if(rows.length!==1||!scope.includes(rows[0].site_id))throw fail('Employee or punch not found.',404);
 return rows[0].local_day;
}
