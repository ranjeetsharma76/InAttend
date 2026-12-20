import {Briefcase} from 'lucide-react';
import {fullDate,ymd} from '../../../lib/time';
import {formatSpanDuration} from '../../employee360/rbac';
import type {Profile} from '../../employee360/types';

interface CareerMilestone{
  id:string;
  kind:'joined'|'rehired'|'transfer'|'separated';
  title:string;
  date:string;
  rangeLabel:string;
  duration:string;
  detail:string;
  isActive:boolean;
}

function buildCareerMilestones(profile:Profile):CareerMilestone[]{
  const today=ymd(new Date());
  const employments=[...profile.employments].sort((a,b)=>a.start_date.localeCompare(b.start_date));
  const out:CareerMilestone[]=[];

  employments.forEach((em,ei)=>{
    const assigns=profile.assignments
      .filter(a=>a.employment_id===em.id)
      .sort((a,b)=>a.effective_from.localeCompare(b.effective_from));
    const first=assigns[0];
    const firstEnd=first?.effective_to||em.end_date;

    out.push({
      id:`emp-${em.id}`,
      kind:ei===0?'joined':'rehired',
      title:ei===0?'Joined company':'Rehired',
      date:em.start_date,
      rangeLabel:`${fullDate(em.start_date)} → ${em.end_date?fullDate(em.end_date):'Present'}`,
      duration:formatSpanDuration(em.start_date,assigns.length>1?firstEnd:em.end_date),
      detail:[em.employment_type||'Full-time',first?[first.site_name,first.department_name,first.designation_name].filter(Boolean).join(' · '):''].filter(Boolean).join(' · '),
      isActive:!em.end_date&&assigns.length<=1,
    });

    for(let i=1;i<assigns.length;i++){
      const prev=assigns[i-1];
      const cur=assigns[i];
      const siteChanged=cur.site_id!==prev.site_id;
      const deptChanged=cur.department_id!==prev.department_id;
      const desigChanged=cur.designation_id!==prev.designation_id;
      const title=
        siteChanged&&desigChanged?'Site & Role Transfer':
        siteChanged?'Site Transfer':
        desigChanged?'Designation Change':
        deptChanged?'Department Transfer':
        'Assignment Update';
      const spanEnd=cur.effective_to||em.end_date;
      const isCur=!em.end_date&&(!cur.effective_to||cur.effective_to>=today)&&i===assigns.length-1;

      out.push({
        id:`assign-${cur.id}`,
        kind:'transfer',
        title,
        date:cur.effective_from,
        rangeLabel:`${fullDate(cur.effective_from)} → ${spanEnd?fullDate(spanEnd):'Present'}`,
        duration:formatSpanDuration(cur.effective_from,spanEnd),
        detail:[cur.site_name,cur.department_name,cur.designation_name].filter(Boolean).join(' · '),
        isActive:isCur,
      });
    }

    if(em.end_date){
      out.push({
        id:`sep-${em.id}`,
        kind:'separated',
        title:'Separated',
        date:em.end_date,
        rangeLabel:`${fullDate(em.start_date)} → ${fullDate(em.end_date)}`,
        duration:formatSpanDuration(em.start_date,em.end_date),
        detail:em.end_reason||'Employment ended',
        isActive:false,
      });
    }
  });

  return out;
}

export function CareerTimelineCard({profile}:{profile:Profile}){
  const milestones=buildCareerMilestones(profile);

  return <section className="e360-card" aria-label="Career milestone timeline">
    <div className="e360-card-head">
      <div>
        <h4><Briefcase size={13}/>Career milestone timeline ({milestones.length})</h4>
        <p className="muted">Joining, site &amp; department transfers, designation changes, and rehire spans</p>
      </div>
    </div>

    {!milestones.length?(
      <p className="muted" style={{margin:0,fontSize:12}}>No employment or assignment milestones recorded yet.</p>
    ):(
      <ol className="e360-career-tl">
        {milestones.map(m=>(
          <li key={m.id} className={`e360-career-item is-${m.kind}${m.isActive?' is-active':''}`}>
            <span className="e360-career-dot" aria-hidden="true"/>
            <div className="e360-career-content">
              <div className="e360-career-top">
                <div className="e360-career-title-row">
                  <strong>{m.title}</strong>
                  <span className="e360-span-badge mono tabular-nums">{m.duration}</span>
                </div>
                <span className="e360-career-date mono tabular-nums">{fullDate(m.date)}</span>
              </div>
              {m.detail&&<div className="e360-career-detail">{m.detail}</div>}
              <div className="e360-career-range mono tabular-nums">{m.rangeLabel}</div>
            </div>
          </li>
        ))}
      </ol>
    )}
  </section>;
}
