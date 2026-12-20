import {Building2,CalendarDays,Clock,IndianRupee,MapPin,RefreshCw,TrendingUp,Users} from 'lucide-react';
import {useMemo,useState} from 'react';
import {api} from '../api';
import {ExportMenu} from '../components/ExportMenu';
import {DataGrid,ErrorState,Kpis,Loading,PageHeader,Panel,Pill,useData} from '../components/ui';
import {HeatmapMatrixMark} from '../components/brand/HeatmapMatrixMark';
import {fmtMoney} from '../lib/money';

type AnalyticsData={
  period:{days:number;startDay:string;endDay:string;siteId:string|null};
  currency:string;
  sites:{id:string;code:string;name:string}[];
  kpis:{
    activeHeadcount:number;
    compliancePct:number;
    totalPunches:number;
    overtimeHours:number;
    estOvertimeCost:number;
    leaveDays:number;
    geofenceVerifiedPct:number|null;
    geofenceOutsideCount:number;
    pendingApprovals:number;
  };
  dailyTrend:{date:string;present:number;onLeave:number;punches:number;outsideGeofence:number}[];
  siteBreakdown:{siteId:string;siteName:string;code:string;headcount:number;punches:number;overtimeHours:number;estOvertimeCost:number;leaveDays:number;geofenceVerifiedPct:number|null}[];
  departmentBreakdown:{departmentName:string;headcount:number;leaveDays:number;overtimeHours:number;estOvertimeCost:number}[];
  leaveBreakdown:{leaveType:string;requests:number;days:number}[];
};

function TrendChart({rows}:{rows:AnalyticsData['dailyTrend']}){
  const maxVal=useMemo(()=>Math.max(1,...rows.map(r=>Math.max(r.present,r.onLeave))),[rows]);
  const w=720,h=180,padL=32,padB=26,padT=14,padR=12;
  const innerW=w-padL-padR;
  const innerH=h-padT-padB;
  const step=rows.length>0?innerW/rows.length:innerW;
  const barW=Math.max(4,Math.min(18,step*0.62));

  return (
    <div style={{width:'100%',overflowX:'auto'}}>
      <svg viewBox={`0 0 ${w} ${h}`} style={{width:'100%',minWidth:460,height:190,display:'block'}} role="img" aria-label="Daily attendance and leave trend">
        {[0,0.5,1].map(t=>{
          const y=padT+innerH*(1-t);
          const v=Math.round(maxVal*t);
          return <g key={t}>
            <line x1={padL} y1={y} x2={w-padR} y2={y} stroke="var(--line)" strokeDasharray="3 3"/>
            <text x={padL-6} y={y+3} textAnchor="end" fontSize="10" fill="var(--ink-3)">{v}</text>
          </g>;
        })}
        {rows.map((r,i)=>{
          const x=padL+i*step+(step-barW)/2;
          const pH=(r.present/maxVal)*innerH;
          const lH=(r.onLeave/maxVal)*innerH;
          const showLabel=i===0||i===rows.length-1||i%Math.max(1,Math.floor(rows.length/6))===0;
          return <g key={r.date}>
            <rect x={x} y={padT+innerH-pH} width={barW} height={Math.max(0,pH)} rx={2} fill="var(--accent)" opacity={0.88}>
              <title>{`${r.date}: ${r.present} present, ${r.onLeave} on leave, ${r.punches} punches`}</title>
            </rect>
            {lH>0&&<rect x={x} y={padT+innerH-lH} width={barW} height={Math.max(2,lH)} rx={2} fill="var(--warn)" opacity={0.85}>
              <title>{`${r.date}: ${r.onLeave} on approved leave`}</title>
            </rect>}
            {showLabel&&<text x={x+barW/2} y={h-6} textAnchor="middle" fontSize="10" fill="var(--ink-3)">{r.date.slice(5)}</text>}
          </g>;
        })}
      </svg>
      <div style={{display:'flex',gap:16,fontSize:12,color:'var(--ink-2)',marginTop:6}}>
        <span style={{display:'inline-flex',alignItems:'center',gap:6}}><span style={{width:10,height:10,borderRadius:2,background:'var(--accent)',display:'inline-block'}}/>Employees present</span>
        <span style={{display:'inline-flex',alignItems:'center',gap:6}}><span style={{width:10,height:10,borderRadius:2,background:'var(--warn)',display:'inline-block'}}/>Approved leave</span>
      </div>
    </div>
  );
}

export function AnalyticsDashboardPage(){
  const [days,setDays]=useState<14|30|90>(30);
  const [siteId,setSiteId]=useState('');
  const q=useData(()=>api<AnalyticsData>(`/analytics/workforce?days=${days}${siteId?`&siteId=${encodeURIComponent(siteId)}`:''}`),[days,siteId]);

  const d=q.data;

  function buildAnalyticsDataset(){
    if(!d)return {title:'Workforce Analytics',headers:[],rows:[]};
    return {
      title:'Workforce Analytics — Site Performance',
      subtitle:`Window: ${d.period.startDay} to ${d.period.endDay} (${d.period.days} days)`,
      filename:`workforce-analytics-${d.period.startDay}-to-${d.period.endDay}`,
      headers:['Site Code','Site Name','Active Headcount','Punches','Approved OT (h)','Est. OT Cost','Leave Days','Geofence Verified %'],
      rows:d.siteBreakdown.map(s=>[
        s.code,s.siteName,s.headcount,s.punches,s.overtimeHours,s.estOvertimeCost,s.leaveDays,
        s.geofenceVerifiedPct===null?'N/A':`${s.geofenceVerifiedPct}%`
      ]),
    };
  }

  const maxSitePunches=Math.max(1,...(d?.siteBreakdown||[]).map(s=>s.punches));

  return <>
    <PageHeader
      title={<span className="inline-actions"><HeatmapMatrixMark/>Workforce analytics</span>}
      tag={`${days}-day window`}
      sub="Track attendance compliance, overtime cost exposure, leave utilization, and GPS geofence reliability across sites and departments."
      actions={<>
        <div className="inline-actions">
          {([14,30,90] as const).map(n=><button key={n} type="button" className={`button sm${days===n?' primary':''}`} onClick={()=>setDays(n)}>{n}d</button>)}
        </div>
        {d&&d.sites.length>1&&<label className="roster-filter-select"><Building2 size={13}/><select value={siteId} onChange={e=>setSiteId(e.target.value)} aria-label="Filter analytics by site"><option value="">All sites</option>{d.sites.map(s=><option key={s.id} value={s.id}>{s.name}</option>)}</select></label>}
        <button className="button" onClick={()=>void q.reload()}><RefreshCw size={14}/>Refresh</button>
        {d&&<ExportMenu
          title="Workforce Analytics"
          filename={`workforce-analytics-${d.period.startDay}-to-${d.period.endDay}`}
          rowCount={d.siteBreakdown.length}
          disabled={d.siteBreakdown.length===0}
          getDataset={buildAnalyticsDataset}
        />}
      </>}
    />

    {q.loading?<Loading/>:q.error?<ErrorState error={q.error} retry={q.reload}/>:d&&<>
      <Kpis items={[
        {label:'Active headcount',value:d.kpis.activeHeadcount,sub:`${d.siteBreakdown.length} active site(s)`,tone:'info',icon:Users},
        {label:'Attendance rate',value:`${d.kpis.compliancePct}%`,sub:`${d.kpis.totalPunches} punches logged`,tone:d.kpis.compliancePct>=80?'ok':'warn',icon:TrendingUp},
        {label:'Approved overtime',value:`${d.kpis.overtimeHours} h`,sub:`Last ${d.period.days} days`,tone:'accent',icon:Clock},
        {label:'Est. overtime cost',value:fmtMoney(d.kpis.estOvertimeCost,d.currency),sub:'At 1.5× hourly rate',tone:d.kpis.estOvertimeCost>0?'warn':'neutral',icon:IndianRupee},
        {label:'Leave utilization',value:`${d.kpis.leaveDays} d`,sub:`${d.kpis.pendingApprovals} pending approvals`,tone:'info',icon:CalendarDays},
        {label:'GPS geofence pass',value:d.kpis.geofenceVerifiedPct===null?'—':`${d.kpis.geofenceVerifiedPct}%`,sub:d.kpis.geofenceOutsideCount?`${d.kpis.geofenceOutsideCount} outside perimeter`:'No geofence exceptions',tone:d.kpis.geofenceOutsideCount?'warn':'ok',icon:MapPin},
      ]}/>

      <div className="stack">
        <Panel title="Daily presence & leave trend" sub={`From ${d.period.startDay} to ${d.period.endDay}`}>
          <div className="panel-body">
            <TrendChart rows={d.dailyTrend}/>
          </div>
        </Panel>

        <Panel title="Site performance & overtime cost" sub="Headcount, attendance punch volume, overtime exposure, and GPS verification by site.">
          <DataGrid
            label="Site analytics breakdown"
            rows={d.siteBreakdown}
            rowKey={s=>s.siteId}
            empty="No active sites found."
            columns={[
              {id:'site',label:'Site',render:s=><><strong>{s.siteName}</strong><small className="mono">{s.code}</small></>},
              {id:'hc',label:'Headcount',render:s=><span className="mono">{s.headcount}</span>},
              {id:'punches',label:'Punch activity',render:s=><div style={{display:'flex',alignItems:'center',gap:8}}>
                <div style={{width:90,height:7,borderRadius:4,background:'var(--surface-2)',overflow:'hidden'}}><div style={{width:`${Math.round((s.punches/maxSitePunches)*100)}%`,height:'100%',background:'var(--accent)'}}/></div>
                <span className="mono">{s.punches}</span>
              </div>},
              {id:'ot',label:'Overtime',render:s=><span className="mono">{s.overtimeHours} h</span>},
              {id:'cost',label:'Est. OT cost',render:s=><strong className="mono">{fmtMoney(s.estOvertimeCost,d.currency)}</strong>},
              {id:'leave',label:'Leave days',render:s=><span className="mono">{s.leaveDays} d</span>},
              {id:'geo',label:'Geofence',render:s=>s.geofenceVerifiedPct===null?<span className="muted">No GPS punches</span>:<Pill tone={s.geofenceVerifiedPct>=90?'ok':'warn'}>{s.geofenceVerifiedPct}% verified</Pill>},
            ]}
          />
        </Panel>

        <div className="grid g-2">
          <Panel title="Department breakdown" sub="Headcount, leave days, and overtime cost by department.">
            <DataGrid
              label="Department breakdown"
              rows={d.departmentBreakdown}
              rowKey={x=>x.departmentName}
              empty="No department assignments."
              columns={[
                {id:'dept',label:'Department',render:x=><strong>{x.departmentName}</strong>},
                {id:'hc',label:'People',render:x=><span className="mono">{x.headcount}</span>},
                {id:'lv',label:'Leave',render:x=><span className="mono">{x.leaveDays} d</span>},
                {id:'ot',label:'OT cost',render:x=><span className="mono">{fmtMoney(x.estOvertimeCost,d.currency)}</span>},
              ]}
            />
          </Panel>

          <Panel title="Leave utilization by category" sub="Approved leave volume grouped by leave type.">
            <DataGrid
              label="Leave utilization"
              rows={d.leaveBreakdown}
              rowKey={x=>x.leaveType}
              empty="No approved leave in this period."
              columns={[
                {id:'lt',label:'Leave type',render:x=><strong>{x.leaveType}</strong>},
                {id:'req',label:'Requests',render:x=><span className="mono">{x.requests}</span>},
                {id:'days',label:'Total days',render:x=><strong className="mono tone-info">{x.days} d</strong>},
              ]}
            />
          </Panel>
        </div>
      </div>
    </>}
  </>;
}
