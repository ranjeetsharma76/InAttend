// Verify the exact source/target types before requesting a lossless SQL DATE
// projection. Unknown schemas or unavailable metadata must not be guessed.
export async function prepareMssqlFlagReads(q){
 const schema=await q('SELECT SCHEMA_NAME() AS default_schema');
 if(schema.length!==1||schema[0].default_schema!=='dbo')throw new Error('Module flag maintenance requires the dbo default schema.');
 const columns=await q(`SELECT t.name AS table_name,c.name AS column_name,TYPE_NAME(c.user_type_id) AS type_name,c.max_length
  FROM sys.tables t JOIN sys.schemas s ON s.schema_id=t.schema_id
  JOIN sys.columns c ON c.object_id=t.object_id
  WHERE s.name='dbo' AND t.name IN ('tenant_module_flags','tenant_module_flags_v2')
   AND c.name IN ('effective_from','updated_at')`);
 const types=new Map();
 for(const col of columns){
  const key=`${col.table_name}.${col.column_name}`;
  if(types.has(key))throw new Error('Ambiguous module flag column metadata.');
  types.set(key,col);
 }
 const bounded=(col,limit)=>col&&((col.type_name==='varchar'&&col.max_length>0&&col.max_length<=limit)||
  (col.type_name==='nvarchar'&&col.max_length>0&&col.max_length<=limit*2));
 for(const table of ['tenant_module_flags','tenant_module_flags_v2']){
  const day=types.get(`${table}.effective_from`),instant=types.get(`${table}.updated_at`);
  if(!(day?.type_name==='date'||bounded(day,10))||!bounded(instant,40))
   throw new Error('Unsupported or unavailable module flag date metadata; lossless reads cannot be established.');
 }
 const legacyDate=types.get('tenant_module_flags.effective_from').type_name==='date';
 const stagedDate=types.get('tenant_module_flags_v2.effective_from').type_name==='date';
 return (sql,args)=>{
  const table=sql.match(/^SELECT id,tenant_id,company_id,module_key,is_entitled,is_enabled,mode_code,effective_from,disabled_reason,row_version,updated_by,updated_at FROM (tenant_module_flags(?:_v2)?) ORDER BY id$/)?.[1];
  const dateColumn=table==='tenant_module_flags'?legacyDate:table==='tenant_module_flags_v2'?stagedDate:false;
  return q(dateColumn?sql.replace('mode_code,effective_from,disabled_reason','mode_code,CONVERT(NVARCHAR(10),effective_from,23) AS effective_from,disabled_reason'):sql,args);
 };
}
