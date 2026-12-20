// Two-pass bounded scan for heatmap filters derived from attendance or hierarchy.
export async function prepareFilteredPages(compute,q,user,params) {
 const search=String(params.q||'').trim().toLowerCase(),shift=String(params.shiftMasterId||'');
 const cfSlot=String(params.cfSlot||''),cfValue=String(params.cfValue||'');
 const exceptions=['1','true'].includes(params.exceptionsOnly);
 if(!search&&!shift&&!(cfSlot&&cfValue)&&!exceptions)return null;
 // Flat scopes with text search only are paged directly in SQL by computeHeatmapDataset.
 if(search&&!shift&&!(cfSlot&&cfValue)&&!exceptions&&['org_rollup','site_shift','department'].includes(params.scope||'extended'))return null;
 const metadataSearch=Boolean(search&&!shift&&!(cfSlot&&cfValue));
 const batchSize=metadataSearch?1000:500,dayWindows=new Map(),minuteCache=new Map(),sharedRef={};
 const base={...params,q:undefined,shiftMasterId:undefined,cfSlot:undefined,cfValue:undefined,exceptionsOnly:undefined,page:1,pageSize:batchSize,exportAll:false,_scanRaw:true,_metadataOnly:metadataSearch,_dayWindows:dayWindows,_minuteCache:minuteCache,_sharedRef:sharedRef};
 const first=await compute(q,user,base);
 if(first.summaryScope!=='page')return null;
 base._knownTotal=first.total;
 const metadata=[],pages=Math.ceil(first.total/batchSize);
 for(let page=1;page<=pages;page++){
  const data=page===1?first:await compute(q,user,{...base,page});
  for(const row of data.rows)metadata.push({id:row.employeeId,parent:row.parentId,exception:row.summary.hasExceptions,
   shift:row.shiftMasterId,search:`${row.displayName} ${row.employeeNumber} ${row.designationName} ${row.departmentName} ${row.siteName}`.toLowerCase(),cf:row._filterValues||{}});
  // Let incoming reads and completed responses run between expensive batches.
  await new Promise(resolve=>setImmediate(resolve));
 }
 const byId=new Map(metadata.map(row=>[row.id,row]));let filtered=metadata;
 if(cfSlot&&cfValue&&first.filters.customFields?.some(cf=>cf.slotKey===cfSlot))filtered=filtered.filter(row=>String(row.cf[cfSlot]||'')===cfValue);
 if(shift)filtered=filtered.filter(row=>row.shift===shift);
 const preserveAncestors=(rows,predicate)=>{
  const keep=new Set();for(const row of rows){if(!predicate(row))continue;let current=row;const visited=new Set();
   while(current&&!visited.has(current.id)){visited.add(current.id);keep.add(current.id);current=byId.get(current.parent)}
  }return rows.filter(row=>keep.has(row.id));
 };
 if(search)filtered=preserveAncestors(filtered,row=>row.search.includes(search));
 if(metadataSearch&&exceptions){
  const exceptionsById=new Map();
  for(let offset=0;offset<filtered.length;offset+=500){
   const ids=filtered.slice(offset,offset+500).map(row=>row.id);
   const data=await compute(q,user,{...base,page:1,pageSize:500,_candidateIds:ids,_metadataOnly:false});
   for(const row of data.rows)exceptionsById.set(row.employeeId,row.summary.hasExceptions);
   await new Promise(resolve=>setImmediate(resolve));
  }
  for(const row of filtered)row.exception=exceptionsById.get(row.id)||false;
 }
 if(exceptions)filtered=preserveAncestors(filtered,row=>row.exception);
 const ids=filtered.map(row=>row.id),size=params.pageSize||100;
 return {total:ids.length,async getPage(page){
  const selected=ids.slice((page-1)*size,page*size);
  if(!selected.length)return {...first,rows:[],total:ids.length,filteredCount:ids.length,page,pageSize:size,dailyCoverage:first.days.map(d=>({date:d.date,present:0,total:0,pct:0,isWeeklyOff:false,isHoliday:false})),orgRollup:[]};
  const data=await compute(q,user,{...base,page:1,pageSize:size,_candidateIds:selected,_scanRaw:false,_metadataOnly:false});
  return {...data,total:ids.length,totalScoped:first.totalScoped,filteredCount:ids.length,page,pageSize:size,summaryScope:'page'};
 }};
}
