import {ChevronLeft,ChevronRight,Search} from 'lucide-react';
import {monthName} from '../../lib/time';
import type {DayWindowMode,DepthLimit,FifteenHalf,HeatmapPayload,ScopeKey} from './types';

export function HeatmapToolbar({
  scopes,
  scope,
  onScopeChange,
  ym,
  onPrevMonth,
  onNextMonth,
  isCompact,
  dayWindow,
  onDayWindowChange,
  fifteenHalf,
  onFifteenHalfChange,
  daysCount,
  depthLimit,
  onDepthChange,
  deptFilter,
  onDeptFilterChange,
  siteFilter,
  onSiteFilterChange,
  shiftFilter,
  onShiftFilterChange,
  cfSlotFilter,
  cfValFilter,
  onCfFilterChange,
  search,
  onSearchChange,
  exceptionsOnly,
  onExceptionsOnlyChange,
  filters,
}:{
  scopes:{id:ScopeKey;label:string}[];
  scope:ScopeKey;
  onScopeChange:(next:ScopeKey)=>void;
  ym:{y:number;m:number};
  onPrevMonth:()=>void;
  onNextMonth:()=>void;
  isCompact:boolean;
  dayWindow:DayWindowMode;
  onDayWindowChange:(next:DayWindowMode)=>void;
  fifteenHalf:FifteenHalf;
  onFifteenHalfChange:(next:FifteenHalf)=>void;
  daysCount:number;
  depthLimit:DepthLimit;
  onDepthChange:(next:DepthLimit)=>void;
  deptFilter:string;
  onDeptFilterChange:(next:string)=>void;
  siteFilter:string;
  onSiteFilterChange:(next:string)=>void;
  shiftFilter:string;
  onShiftFilterChange:(next:string)=>void;
  cfSlotFilter:string;
  cfValFilter:string;
  onCfFilterChange:(slotKey:string,val:string)=>void;
  search:string;
  onSearchChange:(next:string)=>void;
  exceptionsOnly:boolean;
  onExceptionsOnlyChange:(next:boolean)=>void;
  filters:HeatmapPayload['filters']|undefined;
}){
  return <>
    {/* Row 1: Scope Tabs (Left) + Month Stepper & Day Window (Right) */}
    <div className="hm-tabs-row">
      <div className="hm-tabs-left" role="tablist" aria-label="Heatmap scopes">
        {scopes.map(s=>(
          <button
            key={s.id}
            type="button"
            role="tab"
            aria-selected={scope===s.id}
            className="hm-scope-tab"
            onClick={()=>onScopeChange(s.id)}
          >
            {s.label}
          </button>
        ))}
      </div>

      <div className="hm-tabs-right">
        <div className="hm-month-stepper">
          <button
            type="button"
            aria-label="Previous month"
            onClick={onPrevMonth}
          >
            <ChevronLeft size={14}/>
          </button>
          <span className="tabular-nums">
            {monthName(ym.y,ym.m).replace(/\s(\d{4})/,' $1')}
          </span>
          <button
            type="button"
            aria-label="Next month"
            onClick={onNextMonth}
          >
            <ChevronRight size={14}/>
          </button>
        </div>

        {!isCompact&&(
          <div style={{display:'inline-flex',alignItems:'center',gap:6,flexShrink:0}}>
            <div className="seg-filter" role="group" aria-label="Matrix day window" style={{flexWrap:'nowrap'}}>
              <button type="button" className={dayWindow==='15d'?'active':''} onClick={()=>onDayWindowChange('15d')}>15-Day</button>
              <button type="button" className={dayWindow==='full'?'active':''} onClick={()=>onDayWindowChange('full')}>Full Month</button>
            </div>
            {dayWindow==='15d'&&(
              <div className="seg-filter" role="group" aria-label="15-day window half" style={{flexWrap:'nowrap'}}>
                <button type="button" className={fifteenHalf==='first'?'active':''} onClick={()=>onFifteenHalfChange('first')}>1–15</button>
                <button type="button" className={fifteenHalf==='second'?'active':''} onClick={()=>onFifteenHalfChange('second')}>16–{daysCount||31}</button>
              </div>
            )}
          </div>
        )}
      </div>
    </div>

    {/* Row 2: Filter Controls (Left) + Search Input (Right) */}
    <div className="hm-filters-row">
      <div className="hm-filters-group">
        {(scope==='extended'||scope==='direct')&&(
          <div className="seg-filter" role="group" aria-label="Reporting line depth" style={{flexWrap:'nowrap',flexShrink:0}}>
            {([{v:1,l:'L1 Only'},{v:2,l:'L1–L2'},{v:4,l:'All Lines'}] as const).map(opt=>(
              <button
                key={opt.v}
                type="button"
                className={(scope==='direct'?1:depthLimit)===opt.v?'active':''}
                onClick={()=>onDepthChange(opt.v)}
              >
                {opt.l}
              </button>
            ))}
          </div>
        )}

        {scope==='department'&&(filters?.departments.length||0)>0&&(
          <select value={deptFilter} onChange={e=>onDeptFilterChange(e.target.value)} style={{width:'auto',fontSize:12,padding:'5px 8px',flexShrink:0}} aria-label="Filter department">
            <option value="">All Departments</option>
            {filters?.departments.map(d=><option key={d.id} value={d.id}>{d.name}</option>)}
          </select>
        )}

        {scope==='site_shift'&&(filters?.sites.length||0)>0&&(
          <select value={siteFilter} onChange={e=>onSiteFilterChange(e.target.value)} style={{width:'auto',fontSize:12,padding:'5px 8px',flexShrink:0}} aria-label="Filter site">
            <option value="">All Sites</option>
            {filters?.sites.map(s=><option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        )}

        {(filters?.shiftMasters.length||0)>0&&(
          <select value={shiftFilter} onChange={e=>onShiftFilterChange(e.target.value)} style={{width:'auto',fontSize:12,padding:'5px 8px',flexShrink:0}} aria-label="Filter shift">
            <option value="">All Shifts</option>
            {filters?.shiftMasters.map(s=><option key={s.id} value={s.id}>{s.name} ({s.code})</option>)}
          </select>
        )}

        {(filters?.customFields||[]).map(cf=>(
          <select
            key={cf.slotKey}
            value={cfSlotFilter===cf.slotKey?cfValFilter:''}
            onChange={e=>onCfFilterChange(e.target.value?cf.slotKey:'',e.target.value)}
            style={{width:'auto',fontSize:12,padding:'5px 8px',flexShrink:0}}
            aria-label={`Filter ${cf.label}`}
          >
            <option value="">All {cf.label}</option>
            {cf.options.map(opt=><option key={opt} value={opt}>{opt}</option>)}
          </select>
        ))}

        <label className="hm-exceptions-pill">
          <input
            type="checkbox"
            checked={exceptionsOnly}
            onChange={e=>onExceptionsOnlyChange(e.target.checked)}
          />
          <span>Exceptions Only</span>
        </label>
      </div>

      <div className="hm-filters-group">
        <div className="hm-search-wrap">
          <Search size={13} aria-hidden="true" style={{position:'absolute',left:10,top:'50%',transform:'translateY(-50%)',pointerEvents:'none',zIndex:1}}/>
          <input style={{paddingLeft:30}} value={search} onChange={e=>onSearchChange(e.target.value)} placeholder="Search employee, role, or ID…" aria-label="Search heatmap"/>
        </div>
      </div>
    </div>
  </>;
}
