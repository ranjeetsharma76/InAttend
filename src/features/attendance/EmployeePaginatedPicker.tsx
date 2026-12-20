import {ChevronLeft,ChevronRight,Search} from 'lucide-react';
import {useEffect,useState} from 'react';
import {api} from '../../api';
import {qs} from '../../lib/time';

export type PickerEmployee={
  id:string;
  employee_number:string;
  display_name:string;
  site_name?:string|null;
  department_name?:string|null;
};

export function EmployeePaginatedPicker({
  siteId,
  departmentId,
  selectedIds,
  onToggle,
  onClear,
}:{
  siteId:string;
  departmentId:string;
  selectedIds:string[];
  onToggle:(id:string)=>void;
  onClear:()=>void;
}){
  const [search,setSearch]=useState('');
  const [debouncedQ,setDebouncedQ]=useState('');
  const [offset,setOffset]=useState(0);
  const [items,setItems]=useState<PickerEmployee[]>([]);
  const [total,setTotal]=useState(0);
  const [loading,setLoading]=useState(false);
  const [err,setErr]=useState('');
  const limit=15;

  useEffect(()=>{
    const t=window.setTimeout(()=>{
      setDebouncedQ(search.trim());
      setOffset(0);
    },300);
    return()=>window.clearTimeout(t);
  },[search]);

  useEffect(()=>{
    setOffset(0);
  },[siteId,departmentId]);

  useEffect(()=>{
    const controller=new AbortController();
    setLoading(true);
    setErr('');
    const query=qs({
      limit,
      offset,
      ...(debouncedQ?{q:debouncedQ}:{}),
      ...(siteId?{siteId}:{}),
      ...(departmentId?{departmentId}:{}),
    });
    api<{items:PickerEmployee[];total:number}>(`/rosters/employees-picker?${query}`,{signal:controller.signal})
      .then(res=>{
        if(controller.signal.aborted)return;
        setItems(res.items||[]);
        setTotal(Number(res.total||0));
      })
      .catch(e=>{
        if(controller.signal.aborted||(e as Error).name==='AbortError')return;
        setErr((e as Error).message||'Failed to load employees.');
      })
      .finally(()=>{
        if(!controller.signal.aborted)setLoading(false);
      });
    return()=>controller.abort();
  },[debouncedQ,siteId,departmentId,offset]);

  const selectedSet=new Set(selectedIds);
  const pageStart=total===0?0:offset+1;
  const pageEnd=Math.min(total,offset+items.length);

  return <div className="form-section" style={{marginTop:10}}>
    <div style={{display:'flex',alignItems:'center',justifyContent:'space-between',gap:8,flexWrap:'wrap',marginBottom:6}}>
      <h4 style={{margin:0}}>Custom employee selection ({selectedIds.length} selected)</h4>
      {selectedIds.length>0&&(
        <button type="button" className="link" onClick={onClear}>Clear selected</button>
      )}
    </div>

    <div className="search" style={{marginBottom:8}}>
      <Search size={14} aria-hidden="true"/>
      <input
        type="search"
        value={search}
        onChange={e=>setSearch(e.target.value)}
        placeholder="Search employee name or code (300ms server search)…"
        aria-label="Search employees for bulk shift change"
      />
    </div>

    {err&&<div className="alert error" role="alert" style={{marginBottom:8}}>{err}</div>}

    <div style={{border:'1px solid var(--line)',borderRadius:8,maxHeight:185,overflowY:'auto',background:'var(--surface)'}}>
      {loading&&items.length===0?(
        <div className="muted" style={{padding:12,fontSize:12}}>Searching employees…</div>
      ):items.length===0?(
        <div className="muted" style={{padding:12,fontSize:12}}>No matching active employees in scope.</div>
      ):(
        items.map(emp=>(
          <label
            key={emp.id}
            style={{
              display:'flex',alignItems:'center',justifyContent:'space-between',gap:8,
              padding:'7px 10px',margin:0,cursor:'pointer',
              borderBottom:'1px solid var(--line)',fontSize:12,
            }}
          >
            <span style={{display:'inline-flex',alignItems:'center',gap:8}}>
              <input
                type="checkbox"
                checked={selectedSet.has(emp.id)}
                onChange={()=>onToggle(emp.id)}
                style={{width:'auto',margin:0}}
              />
              <strong>{emp.display_name}</strong>
              <span className="mono muted">{emp.employee_number}</span>
            </span>
            <span className="muted" style={{fontSize:11}}>
              {[emp.site_name,emp.department_name].filter(Boolean).join(' · ')||'—'}
            </span>
          </label>
        ))
      )}
    </div>

    <div style={{display:'flex',alignItems:'center',justifyContent:'space-between',marginTop:6,fontSize:11,color:'var(--muted)'}} className="tabular-nums">
      <span>Showing {pageStart}–{pageEnd} of {total}</span>
      <span className="inline-actions">
        <button type="button" className="button sm" disabled={loading||offset===0} onClick={()=>setOffset(o=>Math.max(0,o-limit))} aria-label="Previous employee page">
          <ChevronLeft size={12}/>
        </button>
        <button type="button" className="button sm" disabled={loading||offset+limit>=total} onClick={()=>setOffset(o=>o+limit)} aria-label="Next employee page">
          <ChevronRight size={12}/>
        </button>
      </span>
    </div>
  </div>;
}
