import {CalendarDays,ChevronDown,ChevronRight,Users} from 'lucide-react';
import {useRef} from 'react';
import {hm,pad} from '../../lib/time';
import {
  CELL_STYLES,
  lineMeta,
  type DayWindowMode,
  type HeatmapCell,
  type HeatmapDay,
  type HeatmapPayload,
  type HeatmapRow,
  type ScopeKey,
} from './types';

export function HeatmapMatrixTable({
  data,
  renderScope,
  visibleDays,
  visibleRows,
  woDateSet,
  isCompact,
  dayWindow,
  isRefreshing,
  collapsed,
  selected,
  onToggleCollapse,
  onSelectCell,
  onDrillDownDepartment,
  hasActiveFilters,
  onResetFilters,
  useSample48,
  onEnableSample48,
}:{
  data:HeatmapPayload;
  renderScope:ScopeKey;
  visibleDays:HeatmapDay[];
  visibleRows:HeatmapRow[];
  woDateSet:Set<string>;
  isCompact:boolean;
  dayWindow:DayWindowMode;
  isRefreshing:boolean;
  collapsed:Set<string>;
  selected:{row:HeatmapRow;cell:HeatmapCell}|null;
  onToggleCollapse:(empId:string)=>void;
  onSelectCell:(row:HeatmapRow,cell:HeatmapCell)=>void;
  onDrillDownDepartment:(deptId:string)=>void;
  hasActiveFilters:boolean;
  onResetFilters:()=>void;
  useSample48:boolean;
  onEnableSample48:()=>void;
}){
  const hoverBarRef=useRef<HTMLDivElement>(null);
  const scrollClass=`hm-scroll-wrap tabular-nums${isRefreshing?' is-refreshing':''}`;

  if(renderScope==='org_rollup'){
    return (
      <div className={scrollClass}>
        <table className="heatmap-table">
          <thead>
            <tr>
              <th className="hm-sticky-left" style={{minWidth:220,textAlign:'left',padding:'10px 14px',borderBottom:'1px solid var(--line)',borderRight:'1px solid var(--line)',fontSize:12,color:'var(--text-2)'}}>
                Department
              </th>
              {visibleDays.map(d=>{
                const isWo=woDateSet.has(d.date);
                return (
                  <th key={d.date} className={isWo?'heatmap-col-wo':undefined} style={{textAlign:'center',padding:'8px 4px',minWidth:46,borderBottom:'1px solid var(--line)',fontSize:11}}>
                    <div style={{fontWeight:700,color:'var(--text)'}}>{pad(d.day)}</div>
                    <div style={{fontWeight:500,color:'var(--muted)',fontSize:10}}>{d.weekday}</div>
                  </th>
                );
              })}
              <th className="hm-sticky-right hm-sticky-right-edge" style={{right:0,textAlign:'right',padding:'10px 14px',borderBottom:'1px solid var(--line)',borderLeft:'1px solid var(--line)',fontSize:12,color:'var(--text-2)'}}>
                Avg P%
              </th>
            </tr>
          </thead>
          <tbody>
            {data.orgRollup.map(org=>(
              <tr key={org.id} className="hm-data-row" onClick={()=>onDrillDownDepartment(org.id==='unassigned'?'':org.id)} style={{cursor:'pointer'}}>
                <td className="hm-sticky-left" style={{padding:'10px 14px',borderBottom:'1px solid var(--line)',borderRight:'1px solid var(--line)'}}>
                  <strong style={{color:'var(--text)'}}>{org.name}</strong>
                  <div style={{fontSize:11,color:'var(--muted)'}}>{org.headcount} employee(s) · Click to drill down</div>
                </td>
                {visibleDays.map(d=>{
                  const cell=org.daily[d.date];
                  const isWo=Boolean(cell?.isWeeklyOff||woDateSet.has(d.date));
                  const pending=Boolean(cell?.isFuture&&!cell?.isHoliday&&!isWo);
                  const bg=cell?.isHoliday?'#EDE9FE':isWo||pending?'#F1F5F9':(cell?.pct??0)>=90?'#DCFCE7':(cell?.pct??0)>=75?'#FEF3C7':'#FFE4E6';
                  const fg=cell?.isHoliday?'#6D28D9':isWo||pending?'#64748B':(cell?.pct??0)>=90?'#15803D':(cell?.pct??0)>=75?'#B45309':'#BE123C';
                  return (
                    <td key={d.date} className={isWo?'heatmap-col-wo':undefined} style={{textAlign:'center',padding:4,borderBottom:'1px solid var(--line)'}}>
                      <span style={{display:'inline-flex',alignItems:'center',justifyContent:'center',width:38,height:28,borderRadius:6,fontSize:10.5,fontWeight:600,background:bg,color:fg}}>
                        {cell?.isHoliday?'H':isWo?'WO':pending?'—':`${cell?.pct??0}%`}
                      </span>
                    </td>
                  );
                })}
                <td className="hm-sticky-right hm-sticky-right-edge" style={{right:0,textAlign:'right',padding:'10px 14px',borderBottom:'1px solid var(--line)',borderLeft:'1px solid var(--line)',fontWeight:700}}>
                  {org.avgPresentPct}%
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  }

  if(visibleRows.length===0){
    return (
      <div className={scrollClass} style={{display:'flex',alignItems:'center',justifyContent:'center'}}>
        <div className="empty-state" style={{padding:32}}>
          <div className="empty-state-icon"><CalendarDays size={18}/></div>
          <h3>No team attendance rows match your filters</h3>
          <p>{isCompact?'No attendance is available in this scope.':'Adjust the scope or filters to find attendance records.'}</p>
          <span className="inline-actions">
            {hasActiveFilters&&<button type="button" className="button sm" onClick={onResetFilters}>Reset filters</button>}
            {!isCompact&&!useSample48&&<button type="button" className="button sm primary" onClick={onEnableSample48}><Users size={13}/>Explore 48-Employee L1–L3 Tree</button>}
          </span>
        </div>
      </div>
    );
  }

  const todayIso=new Date().toISOString().slice(0,10);

  return (
    <div className={scrollClass}>
      <table className={`heatmap-table${isCompact?'':' hm-fill-height'}`}>
        <thead>
          <tr>
            <th className="hm-sticky-left" style={{minWidth:248,maxWidth:272,textAlign:'left',padding:'10px 14px',borderBottom:'1px solid var(--line)',borderRight:'1px solid var(--line)',fontSize:12,fontWeight:600,color:'var(--text-2)'}}>
              Employee
            </th>
            {visibleDays.map(d=>{
              const isToday=d.date===todayIso;
              const isWo=woDateSet.has(d.date);
              const cls=isToday?'heatmap-col-today':isWo?'heatmap-col-wo':undefined;
              return (
                <th key={d.date} className={cls} style={{textAlign:'center',padding:'7px 4px',minWidth:dayWindow==='15d'&&!isCompact?52:44,borderBottom:'1px solid var(--line)',fontSize:11}}>
                  <div style={{fontWeight:700,color:isToday?'var(--accent)':'var(--text)'}}>{pad(d.day)}</div>
                  <div style={{fontWeight:500,color:isToday?'var(--accent)':'var(--muted)',fontSize:10}}>{d.weekday}</div>
                </th>
              );
            })}
            <th className="hm-sticky-right hm-sticky-right-edge" style={{right:136,width:48,minWidth:48,textAlign:'center',padding:'10px 6px',borderBottom:'1px solid var(--line)',borderLeft:'1px solid var(--line)',fontSize:11,fontWeight:700,color:'var(--text-2)'}}>P%</th>
            <th className="hm-sticky-right" style={{right:102,width:34,minWidth:34,textAlign:'center',padding:'10px 4px',borderBottom:'1px solid var(--line)',fontSize:11,fontWeight:700,color:'#15803D'}}>P</th>
            <th className="hm-sticky-right" style={{right:68,width:34,minWidth:34,textAlign:'center',padding:'10px 4px',borderBottom:'1px solid var(--line)',fontSize:11,fontWeight:700,color:'#B45309'}}>LT</th>
            <th className="hm-sticky-right" style={{right:34,width:34,minWidth:34,textAlign:'center',padding:'10px 4px',borderBottom:'1px solid var(--line)',fontSize:11,fontWeight:700,color:'#BE123C'}}>A</th>
            <th className="hm-sticky-right" style={{right:0,width:34,minWidth:34,textAlign:'center',padding:'10px 4px',borderBottom:'1px solid var(--line)',fontSize:11,fontWeight:700,color:'#1D4ED8'}}>L</th>
          </tr>
        </thead>
        <tbody
          onMouseOver={e=>{
            const el=hoverBarRef.current;
            if(!el)return;
            const btn=(e.target as HTMLElement).closest<HTMLElement>('[data-preview]');
            if(btn?.dataset.preview)el.textContent=btn.dataset.preview;
          }}
          onMouseLeave={()=>{
            if(hoverBarRef.current)hoverBarRef.current.textContent='Click any cell to inspect';
          }}
        >
          {visibleRows.map(row=>{
            const lm=lineMeta(row.depth);
            const isSubMgr=row.descendantIds.length>0;
            const isCollapsed=collapsed.has(row.employeeId);
            return (
              <tr key={row.employeeId} className="hm-data-row">
                <td
                  className="hm-sticky-left"
                  style={{
                    borderBottom:'1px solid var(--line)',
                    borderRight:'1px solid var(--line)',
                    boxShadow:`inset 4px 0 0 ${lm.rail}, var(--hm-sticky-shadow-l)`,
                    padding:'8px 12px',
                  }}
                >
                  <div style={{display:'flex',alignItems:'center',justifyContent:'space-between',gap:8,paddingLeft:lm.indent}}>
                    <div style={{display:'flex',alignItems:'flex-start',gap:6,minWidth:0}}>
                      {isSubMgr?(
                        <button
                          type="button"
                          aria-label={isCollapsed?`Expand ${row.displayName}'s team`:`Collapse ${row.displayName}'s team`}
                          onClick={()=>onToggleCollapse(row.employeeId)}
                          style={{border:'none',background:'transparent',padding:'2px',marginTop:1,cursor:'pointer',color:'var(--muted)',display:'inline-flex'}}
                        >
                          {isCollapsed?<ChevronRight size={13}/>:<ChevronDown size={13}/>}
                        </button>
                      ):row.depth>1?(
                        <span aria-hidden="true" style={{color:'var(--faint)',fontSize:12,lineHeight:'18px',marginTop:1}}>↳</span>
                      ):(
                        <span style={{width:14,display:'inline-block'}}/>
                      )}
                      <div style={{minWidth:0}}>
                        <div style={{fontSize:13,fontWeight:600,color:'var(--text)',whiteSpace:'nowrap',overflow:'hidden',textOverflow:'ellipsis'}}>
                          {row.displayName}
                        </div>
                        <div style={{fontSize:11,color:'var(--muted)',whiteSpace:'nowrap',overflow:'hidden',textOverflow:'ellipsis'}}>
                          {row.designationName}
                          {row.teamRollup&&<> · <strong style={{color:'var(--text-2)'}}>{row.teamRollup.teamCount} team · {row.teamRollup.presentPct}% P</strong></>}
                        </div>
                      </div>
                    </div>
                    <span
                      style={{
                        flexShrink:0,fontSize:10,fontWeight:700,padding:'2px 7px',borderRadius:999,
                        background:lm.badgeBg,color:lm.badgeFg,letterSpacing:'0.02em',
                      }}
                    >
                      {lm.label}
                    </span>
                  </div>
                </td>

                {visibleDays.map(d=>{
                  const cell=row.cells[d.date];
                  const isWo=woDateSet.has(d.date)||cell?.code==='WO';
                  const isToday=d.date===todayIso;
                  if(!cell)return <td key={d.date} className={isWo?'heatmap-col-wo':isToday?'heatmap-col-today':undefined} style={{borderBottom:'1px solid var(--line)',padding:'4px 2px'}}/>;
                  const st=CELL_STYLES[cell.code]||CELL_STYLES['—'];
                  const isSel=selected?.row.employeeId===row.employeeId&&selected?.cell.date===d.date;
                  const tip=[
                    `${row.displayName} · ${d.date}`,
                    `Status: ${st.label}`,
                    `Shift: ${cell.shiftName}`,
                    cell.firstIn?`First In: ${cell.firstIn}`:null,
                    cell.lastOut?`Last Out: ${cell.lastOut}`:null,
                    cell.workedMinutes?`Worked: ${hm(cell.workedMinutes)}`:null,
                    cell.exception?`Note: ${cell.exception}`:null,
                  ].filter(Boolean).join('\n');
                  const preview=`${row.displayName} · ${cell.firstIn||'—'}–${cell.lastOut||'—'}`;
                  const tdClass=[
                    isSel?'heatmap-td-selected':isWo?'heatmap-col-wo':isToday?'heatmap-col-today':'',
                  ].filter(Boolean).join(' ')||undefined;
                  return (
                    <td key={d.date} className={tdClass} style={{textAlign:'center',padding:'4px 3px',borderBottom:'1px solid var(--line)'}}>
                      <button
                        type="button"
                        className="heatmap-cell-btn"
                        title={tip}
                        data-preview={preview}
                        onClick={()=>onSelectCell(row,cell)}
                        style={{
                          background:st.bg,color:st.color,
                          border:isSel?'2px solid #0D9488':`1px solid ${st.border}`,
                          boxShadow:isSel?'0 0 0 2px rgba(13,148,136,.22)':undefined,
                        }}
                      >
                        {cell.code}
                      </button>
                    </td>
                  );
                })}

                <td className="hm-sticky-right hm-sticky-right-edge" style={{right:136,width:48,minWidth:48,textAlign:'center',padding:'8px 6px',borderBottom:'1px solid var(--line)',borderLeft:'1px solid var(--line)',fontSize:12,fontWeight:700,color:row.summary.presentPct>=90?'var(--text)':row.summary.presentPct>=80?'#B45309':'#BE123C'}}>{row.summary.presentPct}%</td>
                <td className="hm-sticky-right" style={{right:102,width:34,minWidth:34,textAlign:'center',padding:'8px 4px',borderBottom:'1px solid var(--line)',fontSize:12,fontWeight:600,color:'var(--text-2)'}}>{row.summary.present}</td>
                <td className="hm-sticky-right" style={{right:68,width:34,minWidth:34,textAlign:'center',padding:'8px 4px',borderBottom:'1px solid var(--line)',fontSize:12,fontWeight:600,color:row.summary.late?'#B45309':'var(--faint)'}}>{row.summary.late}</td>
                <td className="hm-sticky-right" style={{right:34,width:34,minWidth:34,textAlign:'center',padding:'8px 4px',borderBottom:'1px solid var(--line)',fontSize:12,fontWeight:600,color:row.summary.absent?'#BE123C':'var(--faint)'}}>{row.summary.absent}</td>
                <td className="hm-sticky-right" style={{right:0,width:34,minWidth:34,textAlign:'center',padding:'8px 4px',borderBottom:'1px solid var(--line)',fontSize:12,fontWeight:600,color:row.summary.leave?'#1D4ED8':'var(--faint)'}}>{row.summary.leave}</td>
              </tr>
            );
          })}
          {!isCompact&&<tr className="hm-spacer-row" aria-hidden="true">
            <td colSpan={visibleDays.length+6}/>
          </tr>}
        </tbody>
        {!isCompact&&<tfoot>
          <tr>
            <td className="hm-sticky-left" style={{padding:'10px 14px',borderTop:'2px solid var(--line-strong)',borderRight:'1px solid var(--line)',fontSize:12,fontWeight:700,color:'var(--text)'}}>
              Daily Coverage (Total {data.filteredCount})
            </td>
            {visibleDays.map(d=>{
              const cov=data.dailyCoverage.find(x=>x.date===d.date);
              const isWo=Boolean(cov?.isWeeklyOff||woDateSet.has(d.date));
              return (
                <td key={d.date} className={isWo?'heatmap-col-wo':undefined} style={{textAlign:'center',padding:'6px 2px',borderTop:'2px solid var(--line-strong)',fontSize:10,lineHeight:1.3}}>
                  <div style={{fontWeight:700,color:'var(--text)'}}>{cov?`${cov.present}/${cov.total}`:'—'}</div>
                  <div style={{color:cov?.isHoliday?'#6D28D9':isWo?'var(--muted)':(cov?.pct??0)>=90?'#15803D':'#B45309',fontWeight:600}}>
                    {cov?.isHoliday?'H':isWo?'WO':`${cov?.pct??0}%`}
                  </div>
                </td>
              );
            })}
            <td colSpan={5} className="hm-sticky-right hm-sticky-right-edge" style={{right:0,borderTop:'2px solid var(--line-strong)',borderLeft:'1px solid var(--line)',padding:'8px 10px',textAlign:'right',fontSize:10.5,color:'var(--muted)'}}>
              <div ref={hoverBarRef} className="heatmap-hover-preview">Click any cell to inspect</div>
            </td>
          </tr>
        </tfoot>}
      </table>
    </div>
  );
}
