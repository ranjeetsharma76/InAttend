// Read neighbouring rosters too. An OUT in the first hours of a month may
// belong to the last shift of the previous month, even in a one-day query.
export function paddedDate(date, offset) {
  return new Date(Date.parse(date+'T00:00:00Z')+offset*86400000).toISOString().slice(0,10);
}

// Capture windows are half-open, matching the published roster calculation.
// Never infer a night shift just because an IN has no OUT before midnight.
export function rosterDateLookup(rosters) {
  const byEmployee=new Map();
  for(const r of rosters){
    if(r.status!=='Published')continue;
    if(!byEmployee.has(r.employee_id))byEmployee.set(r.employee_id,[]);
    byEmployee.get(r.employee_id).push(r);
  }
  for(const rows of byEmployee.values())rows.sort((a,b)=>a.capture_start.localeCompare(b.capture_start));
  return (employee,instant)=>{
    const rows=byEmployee.get(employee);
    if(!rows)return;
    let lo=0,hi=rows.length;
    while(lo<hi){
      const mid=(lo+hi)>>>1;
      if(rows[mid].capture_start<=instant)lo=mid+1;
      else hi=mid;
    }
    const r=rows[lo-1];
    if(r&&instant<r.capture_end)return r.shift_date;
  };
}

// Input rows are ordered by occurrence time and ID. Keep unscheduled punches
// on their historical local day without scanning a whole team for each date.
export function indexAttendanceDays(punches,rosterDate) {
  const scheduled=new Map(),other=new Map();
  for(const punch of punches){
    const employee=punch.employee_id,date=rosterDate(employee,punch.occurred_at);
    const index=date?scheduled:other,key=date?employee+'|'+date:employee;
    if(!index.has(key))index.set(key,[]);
    index.get(key).push(punch);
  }
  return (employee,date,window)=>{
    const shift=scheduled.get(employee+'|'+date)||[];
    const rows=other.get(employee)||[];
    let low=0,high=rows.length;
    while(low<high){
      const mid=(low+high)>>>1;
      if(rows[mid].occurred_at<window.from)low=mid+1;
      else high=mid;
    }
    let end=low;
    while(end<rows.length&&rows[end].occurred_at<window.to)end++;
    const local=rows.slice(low,end);
    if(!local.length)return shift;
    if(!shift.length)return local;
    return [...shift,...local].sort((a,b)=>a.occurred_at.localeCompare(b.occurred_at)||a.id.localeCompare(b.id));
  };
}
