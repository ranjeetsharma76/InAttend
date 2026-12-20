const fail=(message,status)=>Object.assign(new Error(message),{status});
const shift=(date,n)=>new Date(Date.parse(date+'T00:00:00.000Z')+n*86400000).toISOString().slice(0,10);
const formatters=new Map();
const localDate=(instant,zone)=>{if(!formatters.has(zone))formatters.set(zone,new Intl.DateTimeFormat('en-CA',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit'}));return formatters.get(zone).format(new Date(instant))};
// Counts evidence not covered by any assigned shift capture window, respecting dated site zones.
// Records without an unambiguous site may be in the two-day boundary margin and need review.
export async function payrollCoverage(q,company,period){
 const start=period+'-01',next=new Date(Date.UTC(Number(period.slice(0,4)),Number(period.slice(5,7)),1)).toISOString().slice(0,10),from=shift(start,-2),to=shift(next,2);
 const punches=await q('SELECT id,employee_id,occurred_at FROM punches WHERE company_id=? AND occurred_at>=? AND occurred_at<? ORDER BY occurred_at,id LIMIT 50001',[company,from+'T00:00:00.000Z',to+'T00:00:00.000Z']);if(punches.length>50000)throw fail('Too many punches for coverage review.',409);
 const assignments=await q('SELECT a.employee_id,a.effective_from,a.effective_to,s.id AS site_id,s.time_zone FROM employee_assignments a JOIN sites s ON s.id=a.site_id AND s.company_id=a.company_id WHERE a.company_id=? AND a.effective_from<? AND (a.effective_to IS NULL OR a.effective_to>=?)',[company,to,from]);
 const zones=await q('SELECT site_id,effective_from,time_zone FROM site_time_zones WHERE company_id=? AND effective_from<? ORDER BY effective_from DESC',[company,to]);
 const rosters=await q('SELECT employee_id,capture_start,capture_end FROM active_shift_rosters WHERE company_id=? AND capture_start<? AND capture_end>?',[company,to+'T00:00:00.000Z',from+'T00:00:00.000Z']);
 const byPerson=new Map(),bySite=new Map(),byRoster=new Map();for(const a of assignments){if(!byPerson.has(a.employee_id))byPerson.set(a.employee_id,[]);byPerson.get(a.employee_id).push(a)}for(const z of zones){if(!bySite.has(z.site_id))bySite.set(z.site_id,[]);bySite.get(z.site_id).push(z)}for(const r of rosters){if(!byRoster.has(r.employee_id))byRoster.set(r.employee_id,[]);byRoster.get(r.employee_id).push(r)}
 const outside=[],uncertain=[],ambiguous=[],matched=[];
 for(const p of punches){const candidates=[];
  for(const a of byPerson.get(p.employee_id)||[]){const history=bySite.get(a.site_id)||[],possible=new Set([a.time_zone,...history.map(x=>x.time_zone)]);
   for(const zone of possible){const date=localDate(p.occurred_at,zone),effective=history.find(x=>x.effective_from<=date)?.time_zone||a.time_zone;if(zone===effective&&a.effective_from<=date&&(!a.effective_to||a.effective_to>=date))candidates.push({date,site:a.site_id})}
  }
  if(candidates.length!==1){uncertain.push({id:p.id,employeeId:p.employee_id,occurredAt:p.occurred_at});continue}
  const date=candidates[0].date;if(date<start||date>=next)continue;
  const windows=(byRoster.get(p.employee_id)||[]).filter(r=>r.capture_start<=p.occurred_at&&r.capture_end>p.occurred_at),item={id:p.id,employeeId:p.employee_id,occurredAt:p.occurred_at,siteDate:date};
  if(windows.length===0)outside.push(item);else if(windows.length>1)ambiguous.push(item);else matched.push(item);
 }
 return {period,checkedAt:new Date().toISOString(),matched:matched.length,outsideCount:outside.length,ambiguousWindows:ambiguous.length,uncertainSite:uncertain.length,outside:outside.slice(0,100),ambiguous:ambiguous.slice(0,100),uncertain:uncertain.slice(0,100),truncated:outside.length>100||uncertain.length>100||ambiguous.length>100,limitations:'Uncertain-site punches may lie in the two-day UTC boundary margin. This review does not determine payable time.'};
}
