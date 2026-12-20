import {Clock3,Minimize2,ShieldAlert} from 'lucide-react';
import {useEffect,useMemo,useState} from 'react';
import {api,apiText} from '../api';
import {ExportMenu} from '../components/ExportMenu';
import {HeatmapMatrixMark} from '../components/brand/HeatmapMatrixMark';
import {notifyToast} from '../components/Toast';
import {ErrorState,Loading,useData} from '../components/ui';
import {useApp} from '../lib/context';
import {go} from '../lib/router';
import {monthName,pad,qs} from '../lib/time';
import {PunchReviewQueueModal} from './attendance/PunchReviewQueueModal';
import {BulkRegularizationModal} from './BulkRegularizationModal';
import {Employee360Dialog} from './Employee360Dialog';
import {buildEnterprise48Dataset} from './heatmap/demoDataset';
import {HeatmapCellDrawer} from './heatmap/HeatmapCellDrawer';
import {HeatmapMatrixTable} from './heatmap/HeatmapMatrixTable';
import {HeatmapToolbar} from './heatmap/HeatmapToolbar';
import {
  CELL_STYLES,
  type DayWindowMode,
  type DepthLimit,
  type FifteenHalf,
  type HeatmapCell,
  type HeatmapPayload,
  type HeatmapRow,
  type ScopeKey,
} from './heatmap/types';

export type {HeatmapCell,HeatmapDay,HeatmapRow} from './heatmap/types';

function downloadCsvText(text:string,filename:string){
  const url=URL.createObjectURL(new Blob([text],{type:'text/csv;charset=utf-8'}));
  const a=document.createElement('a');
  a.href=url;a.download=filename;a.click();
  setTimeout(()=>URL.revokeObjectURL(url),1000);
}

export function ExtendedTeamHeatmap({
  embedded=false,
  defaultScope='extended',
  showOrgRollup=false,
}:{
  embedded?:boolean;
  defaultScope?:ScopeKey;
  showOrgRollup?:boolean;
}){
  const {workspace,can,roles}=useApp();
  const now=new Date();
  const [ym,setYm]=useState({y:now.getFullYear(),m:now.getMonth()});
  const monthStr=`${ym.y}-${pad(ym.m+1)}`;
  const [scope,setScope]=useState<ScopeKey>(defaultScope);
  const [depthLimit,setDepthLimit]=useState<DepthLimit>(4);
  const [dayWindow,setDayWindow]=useState<DayWindowMode>('full');
  const [fifteenHalf,setFifteenHalf]=useState<FifteenHalf>(now.getDate()<=15?'first':'second');
  const [exceptionsOnly,setExceptionsOnly]=useState(false);
  const [shiftFilter,setShiftFilter]=useState('');
  const [deptFilter,setDeptFilter]=useState('');
  const [siteFilter,setSiteFilter]=useState('');
  const [cfSlotFilter,setCfSlotFilter]=useState('');
  const [cfValFilter,setCfValFilter]=useState('');
  const [search,setSearch]=useState('');
  const [popout,setPopout]=useState(!embedded);
  const [useSample48,setUseSample48]=useState(false);
  const [collapsed,setCollapsed]=useState<Set<string>>(()=>new Set());
  const [selected,setSelected]=useState<{row:HeatmapRow;cell:HeatmapCell}|null>(null);
  const [regBusy,setRegBusy]=useState(false);
  const [regMsg,setRegMsg]=useState('');
  const [regErr,setRegErr]=useState('');
  const [localOverrides,setLocalOverrides]=useState<Record<string,Partial<HeatmapCell>>>({});
  const [open360Id,setOpen360Id]=useState<string|null>(null);
  const [bulkRegOpen,setBulkRegOpen]=useState(false);
  const [reviewQueueOpen,setReviewQueueOpen]=useState(false);
  const [page,setPage]=useState(1);
  const [pageSize,setPageSize]=useState(100);
  useEffect(()=>setPage(1),[scope,monthStr,depthLimit,exceptionsOnly,shiftFilter,deptFilter,siteFilter,cfSlotFilter,cfValFilter,search]);
  const canBulkRegularize=!useSample48&&(can('attendance.write')||roles.includes('manager'));
  const canOpen360=!useSample48&&(can('people.read')||roles.includes('manager'));

  const queryPath=`/heatmap/attendance?${qs({
    scope,month:monthStr,maxDepth:String(depthLimit),page:String(embedded&&!popout?1:page),pageSize:String(embedded&&!popout?5:pageSize),
    ...(workspace==='manager'?{workspace:'manager'}:{}),
    ...(exceptionsOnly?{exceptionsOnly:'1'}:{}),
    ...(shiftFilter?{shiftMasterId:shiftFilter}:{}),
    ...(deptFilter?{departmentId:deptFilter}:{}),
    ...(siteFilter?{siteId:siteFilter}:{}),
    ...(cfSlotFilter&&cfValFilter?{cfSlot:cfSlotFilter,cfValue:cfValFilter}:{}),
    ...(search.trim()?{q:search.trim()}:{}),
  })}`;

  const live=useData(()=>useSample48?Promise.resolve(null):api<HeatmapPayload>(queryPath),[queryPath,useSample48]);
  const sitesMeta=useData(()=>open360Id&&can('people.read')?api<{id:string;code:string;name:string;time_zone:string;status:string}[]>('/org/sites'):Promise.resolve([]),[open360Id]);
  const mastersMeta=useData(()=>open360Id&&can('people.read')?api<{id:string;kind:string;code:string;name:string;parent_id:string|null;status:string}[]>('/org/masters'):Promise.resolve([]),[open360Id]);

  const sample48Base=useMemo(()=>useSample48?buildEnterprise48Dataset(monthStr):null,[useSample48,monthStr]);

  // Signal active overlay/modal backdrop so Layout's attention drawer minimizes cleanly
  useEffect(()=>{
    const isOverlayActive=(popout&&embedded)||Boolean(open360Id)||bulkRegOpen||reviewQueueOpen;
    if(isOverlayActive){
      document.body.dataset.modalActive='true';
      return()=>{delete document.body.dataset.modalActive};
    }
    delete document.body.dataset.modalActive;
  },[popout,embedded,open360Id,bulkRegOpen,reviewQueueOpen]);

  // Apply client-side filters & local live overrides
  const data=useMemo<HeatmapPayload|null>(()=>{
    const raw=useSample48?sample48Base:live.data;
    if(!raw)return null;

    let rows=raw.rows.map(r=>{
      let changed=false;
      const nextCells={...r.cells};
      for(const [k,ov] of Object.entries(localOverrides)){
        const [empId,dt]=k.split('|');
        if(empId===r.employeeId&&nextCells[dt]){
          nextCells[dt]={...nextCells[dt],...ov};
          changed=true;
        }
      }
      if(!changed)return r;
      let present=0,late=0,absent=0,leave=0,missingPunch=0,workingDays=0;
      for(const c of Object.values(nextCells)){
        if(c.code==='P'){present++;workingDays++}
        else if(c.code==='LT'){late++;workingDays++}
        else if(c.code==='A'){absent++;workingDays++}
        else if(c.code==='MP'){missingPunch++;workingDays++}
        else if(c.code==='L'){leave++}
      }
      const denom=workingDays+leave;
      const presentPct=denom?Math.round(((present+late*0.5)/denom)*100):100;
      return {...r,cells:nextCells,summary:{...r.summary,present,late,absent,leave,missingPunch,presentPct,hasExceptions:late>0||absent>0||missingPunch>0}};
    });

    if(useSample48){
      const effDepth=scope==='direct'?1:depthLimit;
      rows=rows.filter(r=>r.depth<=effDepth);
      if(scope==='department'&&deptFilter)rows=rows.filter(r=>r.departmentId===deptFilter);
      if(scope==='site_shift'&&siteFilter)rows=rows.filter(r=>r.siteId===siteFilter);
      if(shiftFilter)rows=rows.filter(r=>r.shiftMasterId===shiftFilter);
      if(search.trim()){
        const q=search.trim().toLowerCase();
        const byId=new Map(rows.map(r=>[r.employeeId,r]));
        const keep=new Set(rows.filter(r=>`${r.displayName} ${r.employeeNumber} ${r.designationName} ${r.departmentName}`.toLowerCase().includes(q)).map(r=>r.employeeId));
        for(const id of [...keep]){let cur=byId.get(id);while(cur?.parentId){keep.add(cur.parentId);cur=byId.get(cur.parentId)}}
        rows=rows.filter(r=>keep.has(r.employeeId));
      }
      if(exceptionsOnly){
        const byId=new Map(rows.map(r=>[r.employeeId,r]));
        const keep=new Set(rows.filter(r=>r.summary.hasExceptions).map(r=>r.employeeId));
        for(const id of [...keep]){let cur=byId.get(id);while(cur?.parentId){keep.add(cur.parentId);cur=byId.get(cur.parentId)}}
        rows=rows.filter(r=>keep.has(r.employeeId));
      }
    }

    const dailyCoverage=raw.days.map(d=>{
      let p=0;
      for(const r of rows){const c=r.cells[d.date]?.code;if(c==='P'||c==='LT'||c==='MP')p++}
      const baseCov=raw.dailyCoverage.find(x=>x.date===d.date);
      return {
        date:d.date,present:p,total:rows.length,
        pct:rows.length?Math.round((p/rows.length)*100):0,
        isWeeklyOff:baseCov?.isWeeklyOff??(d.dow===0||d.dow===6),
        isHoliday:baseCov?.isHoliday??false,
      };
    });

    return {...raw,rows,filteredCount:useSample48?rows.length:raw.filteredCount,dailyCoverage};
  },[useSample48,sample48Base,live.data,localOverrides,scope,depthLimit,deptFilter,siteFilter,shiftFilter,search,exceptionsOnly]);

  const isCompact=embedded&&!popout;
  const isPopoutShell=popout&&embedded;
  const isRefreshing=!useSample48&&live.loading&&Boolean(data);
  const renderScope:ScopeKey=(!useSample48&&live.loading&&data)?data.scope:scope;

  const visibleRows=useMemo(()=>{
    if(!data)return [];
    const byId=new Map(data.rows.map(r=>[r.employeeId,r]));
    const list=data.rows.filter(r=>{
      let cur=r.parentId;
      while(cur){
        if(collapsed.has(cur))return false;
        cur=byId.get(cur)?.parentId||null;
      }
      return true;
    });
    if(isCompact)return list.slice(0,5);
    return list;
  },[data,collapsed,isCompact]);

  // Embedded preview shows crisp 7-day window; Full-Page/Popout supports 15-Day (1–15 / 16–End) or Full Month (28–31d)
  const visibleDays=useMemo(()=>{
    if(!data)return [];
    if(isCompact){
      const todayIso=new Date().toISOString().slice(0,10);
      const idx=data.days.findIndex(d=>d.date===todayIso);
      const end=idx>=0?Math.min(data.days.length,idx+2):Math.min(data.days.length,7);
      const start=Math.max(0,end-7);
      return data.days.slice(start,end);
    }
    if(dayWindow==='15d'){
      return fifteenHalf==='first'?data.days.slice(0,15):data.days.slice(15);
    }
    return data.days;
  },[data,isCompact,dayWindow,fifteenHalf]);

  useEffect(()=>{
    if(!selected)return;
    const onKey=(e:KeyboardEvent)=>{if(e.key==='Escape')setSelected(null)};
    window.addEventListener('keydown',onKey);
    return()=>window.removeEventListener('keydown',onKey);
  },[selected]);

  function toggleCollapse(empId:string){
    setCollapsed(prev=>{
      const next=new Set(prev);
      if(next.has(empId))next.delete(empId);else next.add(empId);
      return next;
    });
  }

  function handleOpen360(employeeId:string){
    // Single-layer focus: collapse slide-over cell drawer before opening center Employee 360° modal
    setSelected(null);
    setOpen360Id(employeeId);
  }

  async function handleExportCsv(){
    if(useSample48&&data){
      const hdr=['Employee Code','Employee Name','Line','Designation','Department', ...data.days.map(d=>`${pad(d.day)} ${d.weekday}`),'P%','P','LT','A','L'];
      const lines=[hdr.map(v=>`"${v}"`).join(',')];
      for(const r of data.rows){
        lines.push([r.employeeNumber,r.displayName,`L${r.depth}`,r.designationName,r.departmentName,...data.days.map(d=>r.cells[d.date]?.code||''),`${r.summary.presentPct}%`,r.summary.present,r.summary.late,r.summary.absent,r.summary.leave].map(v=>`"${String(v).replace(/"/g,'""')}"`).join(','));
      }
      downloadCsvText(lines.join('\r\n'),`inattend-heatmap-${monthStr}.csv`);
      return;
    }
    try{
      const csv=await apiText(`/heatmap/export.csv?${qs({
        scope,month:monthStr,maxDepth:String(depthLimit),
        ...(workspace==='manager'?{workspace:'manager'}:{}),
        ...(exceptionsOnly?{exceptionsOnly:'1'}:{}),
        ...(shiftFilter?{shiftMasterId:shiftFilter}:{}),
        ...(deptFilter?{departmentId:deptFilter}:{}),
        ...(siteFilter?{siteId:siteFilter}:{}),
        ...(cfSlotFilter&&cfValFilter?{cfSlot:cfSlotFilter,cfValue:cfValFilter}:{}),
        ...(search.trim()?{q:search.trim()}:{}),
      })}`);
      downloadCsvText(csv,`inattend-heatmap-${monthStr}.csv`);
      notifyToast('Exported attendance heatmap to CSV.','ok');
    }catch(e){
      setRegErr((e as Error).message);
    }
  }

  function buildHeatmapPdfDataset(){
    if(scope==='org_rollup'&&data?.orgRollup){
      return {
        title:'Organization Attendance Heatmap Rollup',
        subtitle:`${monthName(ym.y,ym.m)} · ${data.orgRollup.length} departments`,
        filename:`org-heatmap-rollup-${monthStr}`,
        headers:['Department','Headcount',...visibleDays.map(d=>`${pad(d.day)} ${d.weekday.slice(0,2)}`),'Avg P%'],
        rows:data.orgRollup.map(org=>[
          org.name,
          org.headcount,
          ...visibleDays.map(d=>{
            const pct=org.daily[d.date]?.pct;
            return pct!==undefined&&pct!==null?`${pct}%`:'-';
          }),
          `${org.avgPresentPct}%`
        ])
      };
    }
    const exportList=data?.rows||visibleRows;
    return {
      title:'Extended Team Attendance Heatmap',
      subtitle:`${monthName(ym.y,ym.m)} · Scope: ${scope} · ${exportList.length} employees`,
      filename:`team-heatmap-${monthStr}`,
      headers:['Code','Employee','Dept / Role','Level','Present','Late','Absent','Leave','Missing Punch','Present %'],
      rows:exportList.map(r=>[
        r.employeeNumber,
        r.displayName,
        r.departmentName||r.designationName||'',
        `L${r.depth}`,
        r.summary.present,
        r.summary.late,
        r.summary.absent,
        r.summary.leave,
        r.summary.missingPunch,
        `${r.summary.presentPct}%`
      ])
    };
  }

  async function approveCellRegularization(){
    if(!selected)return;
    setRegBusy(true);setRegErr('');setRegMsg('');
    const {row,cell}=selected;
    try{
      if(!useSample48){
        await api('/heatmap/regularize-action',{
          method:'POST',
          body:JSON.stringify({employeeId:row.employeeId,date:cell.date,reason:`Approved via Team Heatmap (${cell.exception||cell.code})`}),
        });
      }
      const updatedCell:HeatmapCell={
        ...cell,
        code:'P',
        lateMinutes:0,
        firstIn:cell.firstIn||'09:00 AM',
        lastOut:cell.lastOut||'06:00 PM',
        workedMinutes:cell.workedMinutes||540,
        exception:'Regularization approved',
        regularizationStatus:'Approved',
      };
      setLocalOverrides(prev=>({...prev,[`${row.employeeId}|${cell.date}`]:updatedCell}));
      setSelected({row,cell:updatedCell});
      setRegMsg(`Regularization approved for ${row.displayName} on ${cell.date}.`);
      if(!useSample48)void live.reload();
    }catch(e){
      setRegErr((e as Error).message);
    }finally{
      setRegBusy(false);
    }
  }

  const scopes:{id:ScopeKey;label:string}[]=[
    {id:'direct',label:'Direct Team (L1)'},
    {id:'extended',label:'Team + Extended (L1–L3)'},
    {id:'department',label:'Department'},
    {id:'site_shift',label:'Site / Shift'},
    ...(showOrgRollup||workspace==='hr'||workspace==='ops'?[{id:'org_rollup' as ScopeKey,label:'Org Rollup'}]:[]),
  ];

  const updatedTime=data?.updatedAt?new Intl.DateTimeFormat('en-IN',{hour:'2-digit',minute:'2-digit',hour12:true}).format(new Date(data.updatedAt)):'';
  const woDateSet=useMemo(()=>{
    const s=new Set<string>();
    if(data){
      for(const c of data.dailyCoverage){if(c.isWeeklyOff)s.add(c.date)}
      for(const d of data.days){if(!data.dailyCoverage.length&&(d.dow===0||d.dow===6))s.add(d.date)}
    }
    return s;
  },[data]);

  const cardClass=`panel hm-card ${isPopoutShell?'hm-card-popout':embedded?'hm-card-embedded':'hm-card-stationary'}`;

  const compactHeaderControls=(
    <div style={{display:'flex',alignItems:'center',gap:8,flexWrap:'wrap'}}>
      <div className="inline-actions" role="tablist" aria-label="Heatmap scopes">
        {scopes.filter(s=>['direct','extended','department'].includes(s.id)).map(s=>(
          <button key={s.id} role="tab" aria-selected={scope===s.id} className={`button sm ${scope===s.id?'primary':''}`} onClick={()=>setScope(s.id)}>
            {s.id==='direct'?'Direct':s.id==='extended'?'Extended':'Department'}
          </button>
        ))}
      </div>
      <button
        type="button"
        className="button sm primary"
        onClick={()=>{
          if(workspace==='manager'){go('manager','heatmap');return;}
          if(can('attendance.write')||can('payroll.prepare')){go('ops','heatmap');return;}
          setPopout(true);
        }}
      >
        Open Full-Page Heatmap →
      </button>
    </div>
  );

  const content=<>
    {/* Page Header (only outside card when full-page / pop-out) */}
    {!isCompact&&(
      <div className="hm-page-head">
        <div>
          <h2 className="hm-page-title">
            Extended Team Attendance Heatmap
          </h2>
          <div className="muted tabular-nums" style={{fontSize:12,marginTop:3}}>
            Reporting tree (L1–L3) · <strong>{data?.filteredCount??'…'}</strong> employees{updatedTime?` · Updated ${updatedTime}`:''}
          </div>
        </div>

        <div className="hm-page-actions">
          {canBulkRegularize&&(
            <>
              <button type="button" className="button sm" onClick={()=>setReviewQueueOpen(true)}>
                <ShieldAlert size={13}/>Review Queue
              </button>
              <button type="button" className="button sm" onClick={()=>setBulkRegOpen(true)}>
                <Clock3 size={13}/>Bulk Regularize
              </button>
            </>
          )}
          <ExportMenu
            title="Extended Team Attendance Heatmap"
            filename={`heatmap-${monthStr}`}
            rowCount={scope==='org_rollup'?(data?.orgRollup.length??0):(data?.rows.length??0)}
            disabled={!data}
            csvSubtitle="Full daily matrix (.csv)"
            pdfSubtitle="Summary report (.pdf)"
            onCustomCsv={handleExportCsv}
            getDataset={buildHeatmapPdfDataset}
          />
          <button
            type="button"
            className="button sm primary"
            onClick={()=>{
              if(embedded){setPopout(false);return;}
              go(workspace==='manager'?'manager':workspace,'home');
            }}
          >
            <Minimize2 size={13}/>Compact 7-Day View
          </button>
        </div>
      </div>
    )}

    {/* Unified Card Shell */}
    <div className={cardClass}>
      {isCompact&&(
        <div className="hm-embedded-head">
          <div>
            <h2 className="hm-embedded-title">
              <span style={{display:'inline-flex',alignItems:'center',gap:8}}><HeatmapMatrixMark/>7-Day Team Pulse</span>
            </h2>
            <div className="muted tabular-nums" style={{fontSize:12,marginTop:2}}>
              Reporting tree (L1–L3) · <strong>{data?.filteredCount??'…'}</strong> employees · {monthName(ym.y,ym.m)}
            </div>
          </div>
          {compactHeaderControls}
        </div>
      )}
      {!isCompact&&<HeatmapToolbar
        scopes={scopes}
        scope={scope}
        onScopeChange={setScope}
        ym={ym}
        onPrevMonth={()=>setYm(p=>p.m?{y:p.y,m:p.m-1}:{y:p.y-1,m:11})}
        onNextMonth={()=>setYm(p=>p.m===11?{y:p.y+1,m:0}:{y:p.y,m:p.m+1})}
        isCompact={isCompact}
        dayWindow={dayWindow}
        onDayWindowChange={setDayWindow}
        fifteenHalf={fifteenHalf}
        onFifteenHalfChange={setFifteenHalf}
        daysCount={data?.days.length||31}
        depthLimit={depthLimit}
        onDepthChange={v=>{setDepthLimit(v);if(v>1&&scope==='direct')setScope('extended')}}
        deptFilter={deptFilter}
        onDeptFilterChange={setDeptFilter}
        siteFilter={siteFilter}
        onSiteFilterChange={setSiteFilter}
        shiftFilter={shiftFilter}
        onShiftFilterChange={setShiftFilter}
        cfSlotFilter={cfSlotFilter}
        cfValFilter={cfValFilter}
        onCfFilterChange={(s,v)=>{setCfSlotFilter(s);setCfValFilter(v)}}
        search={search}
        onSearchChange={setSearch}
        exceptionsOnly={exceptionsOnly}
        onExceptionsOnlyChange={setExceptionsOnly}
        filters={data?.filters}
      />}

      {regMsg&&<div className="alert success" role="status" style={{flexShrink:0,margin:'8px 16px 0'}}>{regMsg}</div>}
      {regErr&&<div className="alert error" role="alert" style={{flexShrink:0,margin:'8px 16px 0'}}>{regErr}</div>}

      {/* Matrix Body Shell (keeps previous grid mounted during refresh) */}
      <div className="hm-body-shell">
        {isRefreshing&&(
          <div className="hm-loading-track" aria-hidden="true">
            <div className="hm-loading-bar"/>
          </div>
        )}

        {!data&&live.loading&&!useSample48?(
          <div style={{flex:1,display:'flex',alignItems:'center',justifyContent:'center',padding:24}}>
            <Loading/>
          </div>
        ):!data&&live.error&&!useSample48?(
          <div style={{flex:1,display:'flex',alignItems:'center',justifyContent:'center',padding:24}}>
            <ErrorState error={live.error} retry={live.reload}/>
          </div>
        ):data?(
          <>
            <HeatmapMatrixTable
              data={data}
              renderScope={renderScope}
              visibleDays={visibleDays}
              visibleRows={visibleRows}
              woDateSet={woDateSet}
              isCompact={isCompact}
              dayWindow={dayWindow}
              isRefreshing={isRefreshing}
              collapsed={collapsed}
              selected={selected}
              onToggleCollapse={toggleCollapse}
              onSelectCell={(row,cell)=>{setSelected({row,cell});setRegMsg('');setRegErr('')}}
              onDrillDownDepartment={id=>{setDeptFilter(id);setScope('department')}}
              hasActiveFilters={Boolean(exceptionsOnly||search||shiftFilter||deptFilter||siteFilter||(cfSlotFilter&&cfValFilter))}
              onResetFilters={()=>{setExceptionsOnly(false);setSearch('');setShiftFilter('');setDeptFilter('');setSiteFilter('');setCfSlotFilter('');setCfValFilter('')}}
              useSample48={useSample48}
              onEnableSample48={()=>setUseSample48(true)}
            />
            {selected&&(
              <HeatmapCellDrawer
                selected={selected}
                regBusy={regBusy}
                canViewProfile={canOpen360}
                onClose={()=>setSelected(null)}
                onApproveRegularization={()=>void approveCellRegularization()}
                onOpen360={handleOpen360}
                onReviewed={()=>{void live.reload()}}
              />
            )}
          </>
        ):null}
      </div>

      {/* Stationary Footer Legend */}
      {!isCompact&&!useSample48&&live.data&&<div className="inline-actions" aria-label="Heatmap pages">
        <button type="button" className="button sm" disabled={page<=1} onClick={()=>setPage(p=>p-1)}>Previous</button>
        <span>Showing {Math.min((page-1)*pageSize+1,live.data.total??0)}–{Math.min(page*pageSize,live.data.total??0)} of {live.data.total??0} · Page {page} of {Math.max(1,Math.ceil((live.data.total??0)/pageSize))}{live.data.summaryScope==='page'?' · Coverage and rollups for this page':''}</span>
        <label className="hm-page-size">Rows <select value={pageSize} onChange={event=>{setPageSize(Number(event.target.value));setPage(1)}}>{[25,50,100].map(size=><option key={size} value={size}>{size}</option>)}</select></label>
        <button type="button" className="button sm" disabled={page*pageSize>=(live.data.total??0)} onClick={()=>setPage(p=>p+1)}>Next</button>
      </div>}
      {isCompact?<div className="hm-legend-foot is-compact">
        <span>Showing {visibleRows.length} of {data?.filteredCount??data?.total??0} employees</span>
        <div className="hm-compact-legend" aria-label="Status legend">
          {(['WO','P','LT','MP','A','L','H'] as const).map(code=>{
            const st=CELL_STYLES[code];
            return (
              <span key={code} className="hm-legend-chip" style={{background:st.bg,color:st.color,borderColor:st.border}} title={st.label}>
                {code}
              </span>
            );
          })}
        </div>
      </div>:<div className="hm-legend-foot">
        <div style={{display:'flex',alignItems:'center',gap:14,flexWrap:'wrap'}}>
          <strong style={{color:'var(--text)'}}>Reporting Lines:</strong>
          <span style={{display:'inline-flex',alignItems:'center',gap:5}}><i style={{width:10,height:10,borderRadius:'50%',background:'#0F172A',display:'inline-block'}}/><strong>L1</strong> Direct Team</span>
          <span style={{display:'inline-flex',alignItems:'center',gap:5}}><i style={{width:10,height:10,borderRadius:'50%',background:'#0D9488',display:'inline-block'}}/><strong>L2</strong> Team Leads</span>
          <span style={{display:'inline-flex',alignItems:'center',gap:5}}><i style={{width:10,height:10,borderRadius:'50%',background:'#6366F1',display:'inline-block'}}/><strong>L3</strong> Extended Team</span>
        </div>
        <div style={{display:'flex',alignItems:'center',gap:14,flexWrap:'wrap'}}>
          <strong style={{color:'var(--text)'}}>Attendance Status:</strong>
          {(['P','LT','MP','A','L','H','WO'] as const).map(code=>{
            const st=CELL_STYLES[code];
            return (
              <span key={code} style={{display:'inline-flex',alignItems:'center',gap:5}}>
                <i style={{width:10,height:10,borderRadius:'50%',background:st.color,display:'inline-block'}}/>
                <strong>{code}</strong> {st.label}
              </span>
            );
          })}
        </div>
      </div>}
    </div>

    {open360Id&&<Employee360Dialog
      id={open360Id}
      initialAction=""
      onClose={()=>setOpen360Id(null)}
      onChanged={()=>{void live.reload()}}
      sites={(sitesMeta.data||[]).map(s=>({...s,headcount:0}))}
      masters={mastersMeta.data||[]}
    />}
    <BulkRegularizationModal
      open={bulkRegOpen}
      onClose={()=>setBulkRegOpen(false)}
      onApplied={()=>{void live.reload()}}
    />
    <PunchReviewQueueModal
      open={reviewQueueOpen}
      onClose={()=>setReviewQueueOpen(false)}
      onReviewed={()=>{void live.reload()}}
    />
  </>;

  if(isPopoutShell){
    return <>
      <div className="heatmap-popout-backdrop" onClick={()=>setPopout(false)} aria-hidden="true"/>
      <div className="heatmap-popout-shell" role="dialog" aria-modal="true" aria-label="Extended Team Attendance Heatmap">
        {content}
      </div>
    </>;
  }

  return <div>{content}</div>;
}
