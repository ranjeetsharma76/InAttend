import {ChevronLeft,ChevronRight} from 'lucide-react';
import {monthName,pad,ymd} from '../lib/time';

export type DayTooltip={
  title:string;
  status?:string;
  tone?:'ok'|'warn'|'bad'|'info'|'violet'|'neutral';
  range?:string;
  meta?:string;
  detail?:string;
};
export type DayCell={cls?:string;label?:string;sublabel?:string;title?:string;tooltip?:DayTooltip};

const dow=['Mon','Tue','Wed','Thu','Fri','Sat','Sun'];
export const calendarLegend:[string,string][]=[
  ['d-p','Punch recorded'],
  ['d-x','Incomplete punches'],
  ['d-in','Currently in'],
  ['d-l','Approved leave'],
  ['d-lp','Leave pending'],
  ['d-wfh','WFH / On-Duty'],
  ['d-h','Holiday'],
  ['d-wo','Weekly off']
];

export function MonthCalendar({year,month,cells,onPrev,onNext,onToday,onDay,legend=calendarLegend}:{
  year:number;month:number;cells:Record<string,DayCell>;
  onPrev:()=>void;onNext:()=>void;onToday?:()=>void;onDay?:(date:string)=>void;
  legend?:[string,string][];
}){
  const first=new Date(year,month,1),lead=(first.getDay()+6)%7,days=new Date(year,month+1,0).getDate(),today=ymd(new Date());
  return <div className="cal">
    <div style={{display:'flex',justifyContent:'flex-end',gap:6,marginBottom:10}}>
      <div className="cal-nav">
        <button type="button" onClick={onPrev} aria-label="Previous month"><ChevronLeft size={14}/></button>
        <span style={{minWidth:126,textAlign:'center',fontWeight:600}}>{monthName(year,month)}</span>
        <button type="button" onClick={onNext} aria-label="Next month"><ChevronRight size={14}/></button>
      </div>
      {onToday&&<button type="button" className="cal-today-btn" onClick={onToday}>Today</button>}
    </div>
    <div className="cal-grid" role="grid" aria-label={`Attendance calendar ${monthName(year,month)}`}>
      {dow.map(d=><div key={d} className="cal-dow" role="columnheader">{d}</div>)}
      {Array.from({length:lead},(_,i)=><div key={'b'+i} className="cal-day blank" aria-hidden/>)}
      {Array.from({length:days},(_,i)=>{
        const date=`${year}-${pad(month+1)}-${pad(i+1)}`;
        const c=cells[date]||{};
        const slot=lead+i;
        const col=slot%7;
        const row=Math.floor(slot/7);
        const alignCls=col<=1?'tip-left':col>=5?'tip-right':'tip-center';
        const posCls=row===0?'tip-below':'tip-above';
        const hasTip=Boolean(c.tooltip);
        const isToday=date===today;
        const cls=`cal-day ${c.cls||''} ${isToday?'today':''} ${hasTip?'has-tip':''}`;
        const body=<>
          {isToday&&<em className="cal-today-chip">Today</em>}
          <span className="cal-num">{i+1}</span>
          {c.label&&<small>{c.label}</small>}
          {c.sublabel&&<span className="cal-sublabel">{c.sublabel}</span>}
        </>;
        const tooltipEl=c.tooltip?(
          <div className={`cal-tooltip ${alignCls} ${posCls}`} role="tooltip">
            <div className="cal-tip-head">
              <strong>{c.tooltip.title}</strong>
              {c.tooltip.status&&<span className={`cal-tip-badge is-${c.tooltip.tone||'neutral'}`}>{c.tooltip.status}</span>}
            </div>
            {(c.tooltip.range||c.tooltip.meta)&&<div className="cal-tip-meta">
              {c.tooltip.range&&<span className="mono">{c.tooltip.range}</span>}
              {c.tooltip.range&&c.tooltip.meta&&<span>·</span>}
              {c.tooltip.meta&&<span>{c.tooltip.meta}</span>}
            </div>}
            {c.tooltip.detail&&<p className="cal-tip-detail">{c.tooltip.detail}</p>}
          </div>
        ):null;
        return <div key={date} className={`cal-cell-wrap ${hasTip?'has-tip':''}`}>
          {onDay?
            <button
              type="button"
              className={cls}
              title={hasTip?undefined:(c.title||date)}
              aria-label={`${date}${c.title?': '+c.title:''}`}
              onClick={()=>onDay(date)}
            >{body}</button>:
            <div className={cls} title={hasTip?undefined:c.title}>{body}</div>}
          {tooltipEl}
        </div>;
      })}
    </div>
    <div className="legend">{legend.map(([cls,l])=><span key={cls}><i className={cls}/>{l}</span>)}</div>
  </div>;
}
