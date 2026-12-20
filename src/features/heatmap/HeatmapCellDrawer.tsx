import {AlertTriangle,CheckCircle2,Clock3,ExternalLink,X} from 'lucide-react';
import {hm} from '../../lib/time';
import {PunchReviewDrawerSection} from '../attendance/PunchReviewDrawerSection';
import {CELL_STYLES,type HeatmapCell,type HeatmapRow} from './types';

const initials=(n:string)=>n.split(/\s+/).filter(Boolean).slice(0,2).map(x=>x[0]?.toUpperCase()).join('')||'U';

export function HeatmapCellDrawer({
  selected,
  regBusy,
  canViewProfile,
  onClose,
  onApproveRegularization,
  onOpen360,
  onReviewed,
}:{
  selected:{row:HeatmapRow;cell:HeatmapCell};
  regBusy:boolean;
  canViewProfile:boolean;
  onClose:()=>void;
  onApproveRegularization:()=>void;
  onOpen360:(employeeId:string)=>void;
  onReviewed?:()=>void;
}){
  const st=CELL_STYLES[selected.cell.code]||CELL_STYLES['—'];

  return <aside
    aria-label="Attendance cell details"
    style={{
      width:320,
      flexShrink:0,
      borderLeft:'1px solid var(--line)',
      background:'var(--surface)',
      color:'var(--text)',
      padding:18,
      display:'flex',
      flexDirection:'column',
      gap:14,
      overflowY:'auto',
      boxShadow:'-8px 0 24px rgba(15,23,42,.08)',
    }}
  >
    <div style={{display:'flex',alignItems:'flex-start',justifyContent:'space-between',gap:10}}>
      <div style={{display:'flex',alignItems:'center',gap:10}}>
        <span style={{
          width:38,height:38,borderRadius:'50%',
          background:'var(--teal-soft, #ccfbf1)',color:'var(--teal, #0D9488)',
          fontWeight:700,fontSize:13,display:'inline-flex',alignItems:'center',justifyContent:'center',flexShrink:0,
        }}>
          {initials(selected.row.displayName)}
        </span>
        <div>
          <div style={{fontSize:14,fontWeight:700,color:'var(--text)'}}>{selected.row.displayName}</div>
          <div style={{fontSize:11,color:'var(--muted)'}}>{selected.row.employeeNumber} · {selected.row.designationName}</div>
          <div style={{fontSize:11,color:'var(--text-2)',marginTop:1}} className="tabular-nums">
            {new Intl.DateTimeFormat('en-IN',{weekday:'short',day:'2-digit',month:'short',year:'numeric',timeZone:'UTC'}).format(new Date(`${selected.cell.date}T00:00:00Z`))}
          </div>
        </div>
      </div>
      <button type="button" aria-label="Close detail drawer" onClick={onClose} style={{border:'none',background:'transparent',cursor:'pointer',color:'var(--muted)',padding:4}}>
        <X size={16}/>
      </button>
    </div>

    <div style={{padding:'8px 11px',borderRadius:8,background:st.bg,color:st.color,border:`1px solid ${st.border}`,fontSize:12,fontWeight:600,display:'flex',alignItems:'center',gap:6}}>
      {selected.cell.code==='P'?<CheckCircle2 size={14}/>:selected.cell.code==='LT'||selected.cell.code==='MP'||selected.cell.code==='A'?<AlertTriangle size={14}/>:<Clock3 size={14}/>}
      <span>{selected.cell.exception||st.label}</span>
    </div>

    <div style={{display:'grid',gap:10,fontSize:13}} className="tabular-nums">
      <div>
        <div style={{fontSize:11,color:'var(--muted)'}}>First In</div>
        <div style={{fontWeight:700,color:'var(--text)'}}>{selected.cell.firstIn||'—'}</div>
        <div style={{fontSize:11,color:'var(--muted)'}}>Scheduled: {selected.cell.scheduledStart}</div>
      </div>
      <div>
        <div style={{fontSize:11,color:'var(--muted)'}}>Last Out</div>
        <div style={{fontWeight:700,color:'var(--text)'}}>{selected.cell.lastOut||'—'}</div>
      </div>
      <div>
        <div style={{fontSize:11,color:'var(--muted)'}}>Worked</div>
        <div style={{fontWeight:700,color:'var(--text)'}}>{selected.cell.workedMinutes?hm(selected.cell.workedMinutes):'0h 00m'}</div>
      </div>
      <div>
        <div style={{fontSize:11,color:'var(--muted)'}}>Shift</div>
        <div style={{fontWeight:600,color:'var(--text)'}}>{selected.cell.shiftName}</div>
      </div>
      <div>
        <div style={{fontSize:11,color:'var(--muted)'}}>Site &amp; Department</div>
        <div style={{fontWeight:500,color:'var(--text-2)'}}>{selected.row.siteName} · {selected.row.departmentName}</div>
      </div>
      <div>
        <div style={{fontSize:11,color:'var(--muted)'}}>Exception / Audit Note</div>
        <div style={{fontWeight:500,color:'var(--text-2)'}}>{selected.cell.exception||'None — within attendance policy'}</div>
      </div>
    </div>

    <PunchReviewDrawerSection employeeId={selected.row.employeeId} date={selected.cell.date} onReviewed={onReviewed}/>

    <div style={{display:'flex',flexDirection:'column',gap:8,marginTop:'auto',paddingTop:10,borderTop:'1px solid var(--line)'}}>
      {['LT','A','MP'].includes(selected.cell.code)&&(
        <button type="button" className="button primary" disabled={regBusy} onClick={onApproveRegularization} style={{justifyContent:'center'}}>
          <CheckCircle2 size={14}/>{regBusy?'Approving…':'Approve Regularization'}
        </button>
      )}
      {canViewProfile&&(
        <button type="button" className="button" onClick={()=>onOpen360(selected.row.employeeId)} style={{justifyContent:'center'}}>
          <ExternalLink size={14}/>View Employee 360°
        </button>
      )}
    </div>
  </aside>;
}
