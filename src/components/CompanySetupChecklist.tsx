import {ArrowRight,CheckCircle2,ChevronDown,ChevronUp,Circle,Rocket} from 'lucide-react';
import {useState} from 'react';
import {api} from '../api';
import {Panel,Pill,useData} from './ui';
import {useApp} from '../lib/context';
import {go} from '../lib/router';

type ChecklistItem={
  id:string;title:string;detail:string;done:boolean;
  ws:string;page:string;params?:Record<string,string>;
};
type ChecklistData={completed:number;total:number;percent:number;items:ChecklistItem[]};

export function CompanySetupChecklist({compact=false}:{compact?:boolean}){
  const {can,moduleOn}=useApp();
  const data=useData(()=>api<ChecklistData>('/dashboard/setup-checklist'),[]);
  const [expanded,setExpanded]=useState(!compact);

  if(data.loading||data.error||!data.data)return null;
  const {completed,total,percent,items}=data.data;
  const allDone=completed===total;

  // In compact dashboard mode, stay collapsed by default when 100% complete so it never clutters steady-state ops.
  const open=compact?(allDone?expanded:true):expanded;

  function canAccessItem(item:ChecklistItem):boolean{
    if(item.id==='sites'||item.id==='masters')return can('org.read');
    if(item.id==='employees')return can('people.read');
    if(item.id==='access')return can('access.employees');
    if(item.id==='shifts')return (can('attendance.write')||can('payroll.prepare'))&&can('attendance.read')&&moduleOn('shifts');
    if(item.id==='leave')return can('leave.read')&&moduleOn('leave');
    if(item.id==='devices')return can('devices.manage')&&moduleOn('devices');
    if(item.id==='payroll')return can('payroll.read');
    return true;
  }

  return <Panel
    title={<span style={{display:'inline-flex',alignItems:'center',gap:7}}><Rocket size={15}/>Company onboarding &amp; readiness checklist</span>}
    sub={allDone?'All core workforce, scheduling, leave, device, and payroll modules are configured and operational.':'Complete these guided milestones to bring your company fully live on InAttend.'}
    actions={<span className="inline-actions">
      <Pill tone={allDone?'ok':percent>=60?'info':'warn'}>{completed}/{total} · {percent}%</Pill>
      <button type="button" className="button sm" onClick={()=>setExpanded(v=>!v)}>
        {open?<><ChevronUp size={13}/>Hide</>:<><ChevronDown size={13}/>Review</>}
      </button>
    </span>}
  >
    <div className="panel-body" style={{paddingTop:10}}>
      <div className="hrs-bar" style={{height:7,marginBottom:open?14:0}} aria-label={`Setup completion ${percent}%`}>
        <span style={{width:`${percent}%`}} className={allDone?'is-ok':percent>=50?'is-info':'is-warn'}/>
      </div>
      {open&&<div className="setup-checklist-grid">
        {items.map(item=>{
          const accessible=canAccessItem(item);
          return <div key={item.id} className={`setup-step-card ${item.done?'is-done':''}`}>
            <div className="setup-step-icon">
              {item.done?<CheckCircle2 size={16} className="tone-ok"/>:<Circle size={16} className="muted"/>}
            </div>
            <div className="setup-step-body">
              <strong>{item.title}</strong>
              <small>{item.detail}</small>
            </div>
            {accessible?<button type="button" className={`button sm ${item.done?'ghost':'primary'}`} onClick={()=>go(item.ws,item.page,item.params)}>
              {item.done?'Open':'Configure'}<ArrowRight size={12}/>
            </button>:<Pill tone="neutral">{item.ws==='system'?'System Admin':item.ws==='ops'?'Ops Admin':'HR Admin'}</Pill>}
          </div>;
        })}
      </div>}
    </div>
  </Panel>;
}
