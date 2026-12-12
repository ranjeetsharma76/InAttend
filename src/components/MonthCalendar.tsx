import {ChevronLeft,ChevronRight} from 'lucide-react';
import {monthName,pad,ymd} from '../lib/time';
export type DayCell={cls?:string;label?:string;title?:string};
const dow=['Mon','Tue','Wed','Thu','Fri','Sat','Sun'];
export const calendarLegend:[string,string][]=[['d-p','Punch recorded'],['d-x','Incomplete punches'],['d-in','Currently in'],['d-l','Approved leave'],['d-lp','Leave pending'],['d-h','Holiday'],['d-wo','Weekly off']];
export function MonthCalendar({year,month,cells,onPrev,onNext,onDay,legend=calendarLegend}:{year:number;month:number;cells:Record<string,DayCell>;onPrev:()=>void;onNext:()=>void;onDay?:(date:string)=>void;legend?:[string,string][]}){
 const first=new Date(year,month,1),lead=(first.getDay()+6)%7,days=new Date(year,month+1,0).getDate(),today=ymd(new Date());
 return <div className="cal">
  <div style={{display:'flex',justifyContent:'flex-end',marginBottom:8}}><div className="cal-nav"><button onClick={onPrev} aria-label="Previous month"><ChevronLeft size={14}/></button><span style={{minWidth:120,textAlign:'center'}}>{monthName(year,month)}</span><button onClick={onNext} aria-label="Next month"><ChevronRight size={14}/></button></div></div>
  <div className="cal-grid" role="grid" aria-label={`Attendance calendar ${monthName(year,month)}`}>
   {dow.map(d=><div key={d} className="cal-dow" role="columnheader">{d}</div>)}
   {Array.from({length:lead},(_,i)=><div key={'b'+i} className="cal-day blank" aria-hidden/>)}
   {Array.from({length:days},(_,i)=>{const date=`${year}-${pad(month+1)}-${pad(i+1)}`,c=cells[date]||{},cls=`cal-day ${c.cls||''} ${date===today?'today':''}`;const body=<>{i+1}{c.label&&<small>{c.label}</small>}</>;
    return onDay?<button key={date} className={cls} title={c.title||date} aria-label={`${date}${c.title?': '+c.title:''}`} onClick={()=>onDay(date)}>{body}</button>:<div key={date} className={cls} title={c.title}>{body}</div>})}
  </div>
  <div className="legend">{legend.map(([cls,l])=><span key={cls}><i className={cls}/>{l}</span>)}</div>
 </div>;
}
