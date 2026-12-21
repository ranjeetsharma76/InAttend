// Compare a metadata-visible table/column inventory against the actual bootstrap login.
// Unknown, missing, duplicated, or extra permission rows are blocking.
export async function inspectBootstrapColumns(adminQuery,bootstrapQuery,tables){
 const invalid={ok:false,columnsChecked:0};
 if(typeof adminQuery!=='function'||typeof bootstrapQuery!=='function'||!Array.isArray(tables)||!tables.length)return invalid;
 const rows=await adminQuery("SELECT s.name AS schema_name,t.name AS table_name,c.name AS column_name FROM sys.tables t JOIN sys.schemas s ON s.schema_id=t.schema_id JOIN sys.columns c ON c.object_id=t.object_id WHERE t.is_ms_shipped=0 ORDER BY s.name,t.name,c.column_id");
 const name=x=>typeof x==='string'&&x.length>0&&x.length<=128&&/^[A-Za-z0-9_]+$/.test(x);
 const tableKey=(s,t)=>`${s.toLowerCase()}.${t.toLowerCase()}`;
 if(tables.some(t=>!t||!name(t.schema_name)||!name(t.table_name)))return invalid;
 const allowed=new Set(tables.map(t=>tableKey(t.schema_name,t.table_name)));
 if(allowed.size!==tables.length)return invalid;
 if(!Array.isArray(rows)||!rows.length||rows.some(r=>!name(r.schema_name)||!name(r.table_name)||!name(r.column_name)||!allowed.has(tableKey(r.schema_name,r.table_name))))return invalid;
 const keys=rows.map(r=>`${tableKey(r.schema_name,r.table_name)}.${r.column_name.toLowerCase()}`);
 if(new Set(keys).size!==keys.length||new Set(rows.map(r=>tableKey(r.schema_name,r.table_name))).size!==allowed.size)return invalid;
 let checked=0,ok=true;
 for(let i=0;i<rows.length;i+=120){
  const chunk=rows.slice(i,i+120),pairs=chunk.map(r=>[`[${r.schema_name}].[${r.table_name}]`,r.column_name]);
  const sql=`SELECT v.object_name,v.column_name,HAS_PERMS_BY_NAME(v.object_name,N'OBJECT',N'SELECT',v.column_name,N'COLUMN') AS can_select FROM (VALUES ${pairs.map(()=>'(?,?)').join(',')}) AS v(object_name,column_name)`;
  const found=await bootstrapQuery(sql,pairs.flat());
  if(!Array.isArray(found)||found.length!==pairs.length)return {ok:false,columnsChecked:checked};
  const observed=new Map(found.map(r=>[`${r.object_name}\0${r.column_name}`,r]));
  if(observed.size!==pairs.length)return {ok:false,columnsChecked:checked};
  for(const [object,column] of pairs){
   const row=observed.get(`${object}\0${column}`);checked++;
   const marker=object.toLowerCase()==='[dbo].[inattend_database_identity]'&&column.toLowerCase()==='company_id';
   if(!row||!(marker?(row.can_select===1||row.can_select===true):(row.can_select===0||row.can_select===false)))ok=false;
  }
 }
 return {ok,columnsChecked:checked};
}
