import {Clock3} from 'lucide-react';
import {useState} from 'react';
import type {LiveStatus,PulseDay} from '../../employee360/types';

const STATUS_META:Record<PulseDay['status'],{code:string;label:string;cls:string}>={
  present:{code:'P',label:'Present',cls:'is-present'},
  late:{code:'LT',label:'Late arrival',cls:'is-late'},
  wfh:{code:'WFH',label:'Work from home',cls:'is-wfh'},
  leave:{code:'L',label:'On leave',cls:'is-leave'},
  absent:{code:'A',label:'Absent',cls:'is-absent'},
  weekoff:{code:'WO',label:'Week off',cls:'is-off'},
  holiday:{code:'H',label:'Holiday',cls:'is-off'},
  not_punched:{code:'·',label:'Not punched yet',cls:'is-pending'},
  not_scheduled:{code:'—',label:'No assigned shift',cls:'is-pending'},
};

export function AttendancePulseStrip({
  liveStatus,
  pulse14,
  onTimePct,
  avgDailyHours,
  onOpenAttendance,
}:{
  liveStatus?:LiveStatus;
  pulse14?:PulseDay[];
  onTimePct?:number|null;
  avgDailyHours?:number|null;
  onOpenAttendance:()=>void;
}){
  const days=pulse14||[];
  const [selectedIdx,setSelectedIdx]=useState<number>(Math.max(0,days.length-1));
  const active=days[Math.min(selectedIdx,Math.max(0,days.length-1))]||null;
  const activeMeta=active?STATUS_META[active.status]:null;

  return <section className="e360-card" aria-label="Today shift and 14-day attendance pulse">
    <div className="e360-card-head">
      <div>
        <h4><Clock3 size={13}/>Today &amp; 14-day attendance pulse</h4>
        <p className="muted">
          {liveStatus?.todayShift
            ?`Shift: ${liveStatus.todayShift.name} (${liveStatus.todayShift.start_time}–${liveStatus.todayShift.end_time})`
            :'No shift assigned today'}
          {liveStatus?.label?` · ${liveStatus.label}`:''}
        </p>
      </div>
      <div className="e360-pulse-stats">
        <span><small>On-Time</small><strong className="mono tabular-nums">{onTimePct!==null&&onTimePct!==undefined?`${onTimePct}%`:'—'}</strong></span>
        <span><small>Avg/day</small><strong className="mono tabular-nums">{avgDailyHours!==null&&avgDailyHours!==undefined?`${avgDailyHours}h`:'—'}</strong></span>
        <button type="button" className="button sm ghost" onClick={onOpenAttendance}>Details →</button>
      </div>
    </div>

    {days.length===0?<p className="muted" style={{margin:0,fontSize:12}}>No attendance telemetry recorded in the last 14 days.</p>:<>
      <div className="e360-pulse-grid" role="group" aria-label="Last 14 days attendance status">
        {days.map((d,idx)=>{
          const meta=STATUS_META[d.status];
          const isSel=idx===Math.min(selectedIdx,days.length-1);
          const tip=`${d.weekday} ${d.date} · ${meta.label}${d.firstIn?` · In ${d.firstIn}`:''}${d.lastOut?` · Out ${d.lastOut}`:''}${d.workedHours?` · ${d.workedHours}h`:''}`;
          return <button
            key={d.date}
            type="button"
            className={`e360-pulse-day ${meta.cls}${isSel?' is-selected':''}`}
            title={tip}
            onMouseEnter={()=>setSelectedIdx(idx)}
            onClick={()=>setSelectedIdx(idx)}
          >
            <span className="e360-pulse-wk">{d.weekday.slice(0,2)}</span>
            <span className="e360-pulse-dot" aria-hidden="true">{meta.code}</span>
            <span className="e360-pulse-num tabular-nums">{d.dayShort}</span>
          </button>;
        })}
      </div>

      {active&&activeMeta&&<div className="e360-pulse-detail">
        <span className="mono tabular-nums"><b>{active.weekday} {active.date}</b></span>
        <span>{activeMeta.label}{active.lateMinutes>0?` (${active.lateMinutes}m late)`:''}</span>
        {active.firstIn&&<span className="mono tabular-nums">In {active.firstIn}{active.lastOut?` → Out ${active.lastOut}`:''}</span>}
        {active.workedHours>0&&<span className="mono tabular-nums"><b>{active.workedHours} hrs</b></span>}
      </div>}

      <div className="e360-pulse-legend">
        {(['present','late','wfh','leave','absent','weekoff','not_scheduled'] as const).map(st=>{
          const m=STATUS_META[st];
          return <span key={st}><i className={`e360-leg-dot ${m.cls}`}/>{m.label}</span>;
        })}
      </div>
    </>}
  </section>;
}
