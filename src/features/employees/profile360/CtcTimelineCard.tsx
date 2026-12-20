import {ArrowRight,Eye,EyeOff,TrendingUp} from 'lucide-react';
import {fmtMoney} from '../../../lib/money';
import {fullDate} from '../../../lib/time';
import type {SalaryTimelineStep} from '../../employee360/types';

export function CtcTimelineCard({
  timeline,
  revealComp,
  onToggleReveal,
}:{
  timeline:SalaryTimelineStep[];
  revealComp:boolean;
  onToggleReveal:()=>void;
}){
  if(!timeline.length)return null;
  const first=timeline[0];
  const latest=timeline[timeline.length-1];
  const overallHike=timeline.length>1&&first.annualCtc>0
    ?Number((((latest.annualCtc-first.annualCtc)/first.annualCtc)*100).toFixed(1))
    :null;

  return <section className="e360-card" aria-label="CTC progression timeline">
    <div className="e360-card-head">
      <div>
        <h4><TrendingUp size={13}/>CTC progression timeline</h4>
        <p className="muted">
          {timeline.length===1
            ?`Effective ${fullDate(first.effectiveFrom)} · Initial package`
            :`${timeline.length} pay milestones · ${fullDate(first.effectiveFrom)} to ${fullDate(latest.effectiveFrom)}`}
        </p>
      </div>
      <span className="inline-actions">
        {overallHike!==null&&(
          <span className={`e360-ctc-hike ${overallHike<0?'is-neg':''} mono tabular-nums`}>
            {overallHike>0?'+':''}{overallHike}% cumulative
          </span>
        )}
        <button type="button" className="button sm" onClick={onToggleReveal}>
          {revealComp?<><EyeOff size={12}/>Mask</>:<><Eye size={12}/>Unmask</>}
        </button>
      </span>
    </div>

    <div className="e360-ctc-track">
      {timeline.map((step,idx)=>{
        const isFirst=idx===0;
        const isLast=idx===timeline.length-1;
        const stageLabel=isFirst&&isLast?'Current CTC':isFirst?'Hire CTC':isLast?'Current CTC':'Revision';
        return <div key={step.id} className="e360-ctc-step-wrap">
          <article className={`e360-ctc-step ${isLast?'is-current':''}`}>
            <div className="e360-ctc-step-top">
              <span className="e360-ctc-stage">{stageLabel}</span>
              {idx>0&&step.incrementPct!==null&&(
                <span className={`e360-ctc-hike ${step.incrementPct<0?'is-neg':''} mono tabular-nums`}>
                  {step.incrementPct>0?'+':''}{step.incrementPct}%
                </span>
              )}
            </div>
            <strong className="e360-ctc-amt mono tabular-nums">
              {revealComp?fmtMoney(step.annualCtc,step.currency):'₹ ••••••'}
            </strong>
            <div className="e360-ctc-sub mono tabular-nums">
              {revealComp?`${fmtMoney(step.monthlyGross,step.currency)} / mo gross`:'₹ •••••• / mo'}
            </div>
            <div className="e360-ctc-meta">
              <span className="mono tabular-nums">{fullDate(step.effectiveFrom)}</span>
              {step.reason&&<span>· {step.reason}</span>}
            </div>
          </article>
          {!isLast&&<ArrowRight size={14} className="e360-ctc-arrow" aria-hidden="true"/>}
        </div>;
      })}
    </div>
  </section>;
}
