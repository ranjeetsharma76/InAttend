import {ArrowRight,GitBranch} from 'lucide-react';
import {Pill} from '../../../components/ui';
import type {PersonRelationship} from '../../admin/customFields/types';
import type {Employee360Access,Profile,Profile360} from '../../employee360/types';

export function OrgChainCard({
  profile,
  directReportsList,
  relationships=[],
  access,
  onOpenEmployee,
}:{
  profile:Profile;
  directReportsList:Profile360['directReportsList'];
  relationships?:PersonRelationship[];
  access:Employee360Access;
  onOpenEmployee:(empId:string)=>void;
}){
  const current=profile.assignments.find(a=>!a.effective_to)||profile.assignments[0];
  const visibleReports=directReportsList.slice(0,6);
  const extraCount=Math.max(0,directReportsList.length-visibleReports.length);

  return <section className="e360-card" aria-label="Reporting chain">
    <div className="e360-card-head">
      <div>
        <h4><GitBranch size={13}/>Reporting chain</h4>
        <p className="muted">Manager → Current employee → Direct reports ({directReportsList.length})</p>
      </div>
    </div>

    <div className="e360-org-chain">
      <div className="e360-org-tier">
        <span className="e360-org-role">Manager</span>
        {profile.manager?(
          access.canInspectManagerProfile?(
            <button type="button" className="e360-org-node is-clickable" onClick={()=>onOpenEmployee(profile.manager!.id)}>
              <b>{profile.manager.display_name}</b>
              <small>Open profile →</small>
            </button>
          ):(
            <div className="e360-org-node is-static">
              <b>{profile.manager.display_name}</b>
              <small>Reporting line</small>
            </div>
          )
        ):(
          <div className="e360-org-node is-muted">
            <b>No reporting manager</b>
            <small>Top of tree</small>
          </div>
        )}
      </div>

      <ArrowRight size={14} className="e360-org-arrow" aria-hidden="true"/>

      <div className="e360-org-tier">
        <span className="e360-org-role">Current</span>
        <div className="e360-org-node is-current">
          <b>{profile.employee.display_name}</b>
          <small>{current?.designation_name||profile.employee.employee_number}</small>
        </div>
      </div>

      <ArrowRight size={14} className="e360-org-arrow" aria-hidden="true"/>

      <div className="e360-org-tier is-reports">
        <span className="e360-org-role">Direct reports ({directReportsList.length})</span>
        {directReportsList.length===0?(
          <div className="e360-org-node is-muted">
            <b>Individual contributor</b>
            <small>0 active reports</small>
          </div>
        ):(
          <div className="e360-reports-wrap">
            {visibleReports.map(rep=><button
              key={rep.id}
              type="button"
              className="e360-report-chip"
              onClick={()=>onOpenEmployee(rep.id)}
              title={`Open ${rep.display_name} (${rep.employee_number})`}
            >
              <b>{rep.display_name}</b>
              <small>{rep.designation_name||rep.employee_number}</small>
            </button>)}
            {extraCount>0&&<span className="e360-report-more">+{extraCount} more</span>}
          </div>
        )}
      </div>
    </div>

    {relationships.filter(r=>r.relationship_type!=='PRIMARY').length>0&&(
      <div style={{marginTop:10,paddingTop:10,borderTop:'1px solid var(--line)',display:'flex',gap:8,flexWrap:'wrap',alignItems:'center'}}>
        <span className="muted" style={{fontSize:11.5,fontWeight:600}}>Extended Reporting Links:</span>
        {relationships.filter(r=>r.relationship_type!=='PRIMARY').map(rel=>(
          <span key={rel.id} style={{display:'inline-flex',alignItems:'center',gap:5}}>
            <Pill tone="info">{rel.relationship_type.replace('_',' ')}</Pill>
            {access.canInspectManagerProfile?(
              <button type="button" className="link" style={{fontSize:11.5}} onClick={()=>onOpenEmployee(rel.manager_employee_id)}>
                {rel.manager_name}
              </button>
            ):(
              <span style={{fontSize:11.5}}>{rel.manager_name}</span>
            )}
          </span>
        ))}
      </div>
    )}
  </section>;
}
