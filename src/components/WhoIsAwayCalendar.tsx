import {Building2,CalendarDays,ChevronLeft,ChevronRight,Layers,RotateCcw,Search} from 'lucide-react';
import {useMemo,useState} from 'react';
import {api} from '../api';
import {Dialog,ErrorState,Loading,Panel,Pill,statusTone,useData} from './ui';
import {monthName,pad,shortDate,ymd} from '../lib/time';

type AwayEmployee={
  id:string;employee_number:string;display_name:string;
  site_id:string|null;site_name:string|null;
  department_id:string|null;department_name:string|null;
};
type AwayLeave={
  id:string;employee_id:string;start_date:string;end_date:string;leave_days:number;
  status:string;reason:string;leave_code:string|null;leave_type:string|null;
};
type AwayWorkMode={
  id:string;employee_id:string;mode:'WFH'|'OnDuty';start_date:string;end_date:string;
  location_note:string|null;reason:string;status:string;
};
type AwayHoliday={id:string;holiday_date:string;name:string};
type FilterOption={id:string;name:string};
type AwayPayload={
  from:string;to:string;weeklyOffDays:number[];weeklyOffByEmployee?:Record<string,Record<string,number[]>>;
  holidays:AwayHoliday[];sites:FilterOption[];departments:FilterOption[];
  employees:AwayEmployee[];leaves:AwayLeave[];workModes:AwayWorkMode[];
};

type CellDetail={
  employeeName:string;
  employeeNumber:string;
  date:string;
  kind:'leave'|'workmode';
  title:string;
  status:string;
  period:string;
  reason:string;
  extra?:string;
};

const initials=(n:string)=>n.split(/\s+/).filter(Boolean).slice(0,2).map(x=>x[0]?.toUpperCase()).join('')||'U';

export function WhoIsAwayCalendar({
  scope,
  title='Who’s Away Calendar',
  sub='Monthly view of approved and pending leave, WFH, On-Duty, weekly offs, and company holidays.'
}:{
  scope:'team'|'site'|'company';
  title?:string;
  sub?:string;
}){
  const [month,setMonth]=useState(()=>{const d=new Date();return {y:d.getFullYear(),m:d.getMonth()}});
  const [search,setSearch]=useState('');
  const [siteFilter,setSiteFilter]=useState('');
  const [deptFilter,setDeptFilter]=useState('');
  const [detail,setDetail]=useState<CellDetail|null>(null);

  const daysInMonth=new Date(month.y,month.m+1,0).getDate();
  const from=`${month.y}-${pad(month.m+1)}-01`;
  const to=`${month.y}-${pad(month.m+1)}-${pad(daysInMonth)}`;
  const today=ymd(new Date());

  const query=`/leave/who-is-away?from=${from}&to=${to}&scope=${scope}`;
  const res=useData(()=>api<AwayPayload>(query),[query]);

  const days=useMemo(()=>Array.from({length:daysInMonth},(_,i)=>{
    const d=new Date(month.y,month.m,i+1);
    return {
      num:i+1,
      date:`${month.y}-${pad(month.m+1)}-${pad(i+1)}`,
      dow:d.getDay(),
      shortDow:d.toLocaleDateString('en-IN',{weekday:'short'}).slice(0,2),
    };
  }),[month.y,month.m,daysInMonth]);

  const weeklyOffs=useMemo(()=>new Set(res.data?.weeklyOffDays||[0,6]),[res.data?.weeklyOffDays]);
  const holidayMap=useMemo(()=>new Map((res.data?.holidays||[]).map(h=>[h.holiday_date,h.name])),[res.data?.holidays]);

  const allEmployees=res.data?.employees||[];
  const employees=useMemo(()=>{
    const q=search.trim().toLowerCase();
    return allEmployees.filter(e=>{
      if(siteFilter&&e.site_id!==siteFilter)return false;
      if(deptFilter&&e.department_id!==deptFilter)return false;
      if(q&&!`${e.display_name} ${e.employee_number} ${e.site_name||''} ${e.department_name||''}`.toLowerCase().includes(q))return false;
      return true;
    });
  },[allEmployees,siteFilter,deptFilter,search]);

  const leavesByEmp=useMemo(()=>{
    const map=new Map<string,AwayLeave[]>();
    for(const l of res.data?.leaves||[]){
      const arr=map.get(l.employee_id)||[];
      arr.push(l);
      map.set(l.employee_id,arr);
    }
    return map;
  },[res.data?.leaves]);

  const modesByEmp=useMemo(()=>{
    const map=new Map<string,AwayWorkMode[]>();
    for(const w of res.data?.workModes||[]){
      const arr=map.get(w.employee_id)||[];
      arr.push(w);
      map.set(w.employee_id,arr);
    }
    return map;
  },[res.data?.workModes]);

  const siteOptions=res.data?.sites||[];
  const deptOptions=res.data?.departments||[];
  const hasFilters=Boolean(search.trim()||siteFilter||deptFilter);

  return <>
    <Panel
      title={`${title} · ${monthName(month.y,month.m)}`}
      sub={sub}
      actions={<span className="inline-actions">
        <button type="button" className="button sm" onClick={()=>setMonth(prev=>prev.m?{y:prev.y,m:prev.m-1}:{y:prev.y-1,m:11})} aria-label="Previous month"><ChevronLeft size={14}/></button>
        <button type="button" className="button sm" onClick={()=>{const d=new Date();setMonth({y:d.getFullYear(),m:d.getMonth()})}}>This month</button>
        <button type="button" className="button sm" onClick={()=>setMonth(prev=>prev.m===11?{y:prev.y+1,m:0}:{y:prev.y,m:prev.m+1})} aria-label="Next month"><ChevronRight size={14}/></button>
      </span>}
    >
      <div className="toolbar">
        <div className="search">
          <Search size={14}/>
          <input value={search} onChange={e=>setSearch(e.target.value)} placeholder="Search employee, code, site, department…" aria-label="Search away calendar"/>
        </div>
        {siteOptions.length>1&&<label className="roster-filter-select">
          <Building2 size={13}/>
          <select value={siteFilter} onChange={e=>setSiteFilter(e.target.value)} aria-label="Filter by site">
            <option value="">All sites ({siteOptions.length})</option>
            {siteOptions.map(s=><option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        </label>}
        {deptOptions.length>1&&<label className="roster-filter-select">
          <Layers size={13}/>
          <select value={deptFilter} onChange={e=>setDeptFilter(e.target.value)} aria-label="Filter by department">
            <option value="">All departments ({deptOptions.length})</option>
            {deptOptions.map(d=><option key={d.id} value={d.id}>{d.name}</option>)}
          </select>
        </label>}
        {hasFilters&&<button type="button" className="button sm" onClick={()=>{setSearch('');setSiteFilter('');setDeptFilter('')}}><RotateCcw size={12}/>Reset</button>}
        <span className="count">{employees.length} employee(s)</span>
      </div>

      {res.loading?<Loading/>:res.error?<ErrorState error={res.error} retry={res.reload}/>:employees.length===0?
        <div className="empty-state">
          <div className="empty-state-icon"><CalendarDays size={18}/></div>
          <h3>No employees in view</h3>
          <p>{hasFilters?'Try clearing filters to view everyone in scope.':'No active employees are assigned to this scope.'}</p>
        </div>:
        <>
          <div className="away-grid-wrap" role="region" aria-label={`Who's away calendar for ${monthName(month.y,month.m)}`} tabIndex={0}>
            <table className="away-grid">
              <thead>
                <tr>
                  <th className="away-emp-col">Employee</th>
                  {days.map(d=>{
                    const isOff=employees.length>0&&employees.every(emp=>(res.data?.weeklyOffByEmployee?.[emp.id]?.[d.date]??[...weeklyOffs]).includes(d.dow));
                    const hol=holidayMap.get(d.date);
                    const isToday=d.date===today;
                    return <th
                      key={d.date}
                      className={`away-day-head${isToday?' is-today':''}${hol?' is-hol':isOff?' is-off':''}`}
                      title={hol?`${d.date} · Holiday: ${hol}`:isOff?`${d.date} · Weekly off`:d.date}
                    >
                      {d.num}
                      <small>{d.shortDow}</small>
                    </th>;
                  })}
                </tr>
              </thead>
              <tbody>
                {employees.map(emp=>{
                  const empLeaves=leavesByEmp.get(emp.id)||[];
                  const empModes=modesByEmp.get(emp.id)||[];
                  return <tr key={emp.id}>
                    <td className="away-emp-col">
                      <div className="emp-cell">
                        <span className="avatar-sm">{initials(emp.display_name)}</span>
                        <div>
                          <strong>{emp.display_name}</strong>
                          <small className="mono">{emp.employee_number}{emp.site_name?` · ${emp.site_name}`:''}</small>
                        </div>
                      </div>
                    </td>
                    {days.map(d=>{
                      const isOff=(res.data?.weeklyOffByEmployee?.[emp.id]?.[d.date]??[...weeklyOffs]).includes(d.dow);
                      const hol=holidayMap.get(d.date);
                      const isToday=d.date===today;
                      const lv=empLeaves.find(l=>l.start_date<=d.date&&l.end_date>=d.date);
                      const wm=empModes.find(w=>w.start_date<=d.date&&w.end_date>=d.date);
                      const cls=`away-cell${isToday?' is-today':''}${hol?' is-hol':isOff?' is-off':''}`;
                      if(lv){
                        const code=(lv.leave_code||'LV').slice(0,3).toUpperCase();
                        const chipCls=lv.status==='Pending'?'away-chip away-pending':'away-chip away-leave';
                        return <td key={d.date} className={cls}>
                          <button
                            type="button"
                            className={chipCls}
                            title={`${emp.display_name} · ${lv.leave_type||'Leave'} (${lv.status})`}
                            onClick={()=>setDetail({
                              employeeName:emp.display_name,
                              employeeNumber:emp.employee_number,
                              date:d.date,
                              kind:'leave',
                              title:lv.leave_type||'Leave',
                              status:lv.status,
                              period:`${shortDate(lv.start_date)} – ${shortDate(lv.end_date)} (${lv.leave_days} d)`,
                              reason:lv.reason
                            })}
                          >{code}</button>
                        </td>;
                      }
                      if(wm){
                        const chipCls=wm.status==='Pending'?'away-chip away-pending':wm.mode==='WFH'?'away-chip away-wfh':'away-chip away-od';
                        const label=wm.mode==='WFH'?'WFH':'OD';
                        return <td key={d.date} className={cls}>
                          <button
                            type="button"
                            className={chipCls}
                            title={`${emp.display_name} · ${wm.mode==='WFH'?'Work from home':'On-Duty'} (${wm.status})`}
                            onClick={()=>setDetail({
                              employeeName:emp.display_name,
                              employeeNumber:emp.employee_number,
                              date:d.date,
                              kind:'workmode',
                              title:wm.mode==='WFH'?'Work From Home':'On-Duty',
                              status:wm.status,
                              period:`${shortDate(wm.start_date)} – ${shortDate(wm.end_date)}`,
                              reason:wm.reason,
                              extra:wm.location_note||undefined
                            })}
                          >{label}</button>
                        </td>;
                      }
                      if(hol){
                        return <td key={d.date} className={cls}><span className="away-hol-dot" title={`Holiday: ${hol}`}>H</span></td>;
                      }
                      return <td key={d.date} className={cls}/>;
                    })}
                  </tr>;
                })}
              </tbody>
            </table>
          </div>
          <div className="legend" style={{marginTop:10}}>
            <span><i className="away-swatch away-leave"/>Approved leave</span>
            <span><i className="away-swatch away-pending"/>Pending request</span>
            <span><i className="away-swatch away-wfh"/>WFH</span>
            <span><i className="away-swatch away-od"/>On-Duty</span>
            <span><i className="away-swatch away-hol"/>Holiday</span>
            <span><i className="away-swatch away-off"/>Weekly off</span>
          </div>
        </>}
    </Panel>

    <Dialog open={!!detail} onClose={()=>setDetail(null)} title={detail?`${detail.employeeName} · ${detail.title}`:'Details'} sub={detail?`${detail.employeeNumber} · ${shortDate(detail.date)}`:''}>
      {detail&&<dl className="kv">
        <dt>Status</dt><dd><Pill tone={statusTone(detail.status)}>{detail.status}</Pill></dd>
        <dt>Period</dt><dd className="mono">{detail.period}</dd>
        {detail.extra&&<><dt>Location / note</dt><dd>{detail.extra}</dd></>}
        <dt>Reason</dt><dd style={{whiteSpace:'normal'}}>{detail.reason}</dd>
      </dl>}
    </Dialog>
  </>;
}
