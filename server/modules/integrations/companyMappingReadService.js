import {z} from 'zod';
import {CODE_MAPPING_CATEGORIES,EXTERNAL_SOURCES} from '../../../shared/integrations/constants.js';

const querySchema=z.object({
 page:z.coerce.number().int().min(1).max(1000000).default(1),
 pageSize:z.coerce.number().int().min(1).max(100).default(25),
 search:z.string().trim().max(128).default(''),
 sortBy:z.enum(['externalSource','category','externalCode','updatedAt']).default('externalCode'),
 sortDir:z.enum(['asc','desc']).default('asc'),
 externalSource:z.union([z.enum(EXTERNAL_SOURCES),z.literal('')]).default(''),
 category:z.union([z.enum(CODE_MAPPING_CATEGORIES),z.literal('')]).default('')
}).strict();
const invalid=()=>new Error('Company mapping read returned invalid or out-of-scope data.');
const same=(a,b)=>typeof a==='string'&&typeof b==='string'&&a.toLowerCase()===b.toLowerCase();

export async function listCompanyMappingsScoped({db,user,query={}}){
 if(typeof db?.scopedTransaction!=='function'||typeof user?.company_id!=='string')throw invalid();
 const tenant=user.tenant_id||user.home_company_id||user.company_id;
 if(db.provider==='mssql'&&(!user.tenant_id||!Number.isSafeInteger(db.schemaVersion)||db.schemaVersion<127))throw Object.assign(new Error('Scoped mapping reads require a verified database upgrade.'),{status:409,code:'MAPPING_SCOPE_UNAVAILABLE'});
 const input=querySchema.parse(query);
 return db.scopedTransaction(user,async q=>{
  let rows;
  if(db.provider==='mssql'&&!db.singleIdentityRouting)rows=await q('EXEC dbo.inattend_list_company_integration_mappings_v2 ?,?,?,?,?,?,?,?,?',[tenant,user.company_id,input.page,input.pageSize,input.search,input.sortBy,input.sortDir,input.externalSource,input.category]);
  else {
   const where=['tenant_id=?','(company_id IS NULL OR company_id=?)'],args=[tenant,user.company_id];
   if(input.search){where.push('(LOWER(external_code) LIKE ? OR LOWER(internal_code) LIKE ?)');const s=`%${input.search.toLowerCase()}%`;args.push(s,s)}
   if(input.externalSource){where.push('external_source=?');args.push(input.externalSource)}
   if(input.category){where.push('category=?');args.push(input.category)}
   const count=await q(`SELECT COUNT(*) AS total_count FROM external_code_mappings WHERE ${where.join(' AND ')}`,args);
   if(count.length!==1||count[0].total_count===null||count[0].total_count===undefined)throw invalid();
   const total=Number(count[0].total_count);if(!Number.isSafeInteger(total)||total<0)throw invalid();
   const column={externalSource:'external_source',category:'category',externalCode:'external_code',updatedAt:'updated_at'}[input.sortBy],dir=input.sortDir==='desc'?'DESC':'ASC';
   const page=await q(`SELECT id,tenant_id,company_id,external_source,category,external_code,internal_code,is_active,row_version,updated_at,archived_at FROM external_code_mappings WHERE ${where.join(' AND ')} ORDER BY ${column} ${dir},id ASC LIMIT ? OFFSET ?`,[...args,input.pageSize,(input.page-1)*input.pageSize]);
   rows=page.length?page.map(r=>({...r,total_count:total})):[{id:null,total_count:total}];
  }
  if(!Array.isArray(rows)||!rows.length||rows.length>input.pageSize)throw invalid();
  if(rows[0]?.total_count===null||rows[0]?.total_count===undefined||typeof rows[0]?.total_count==='boolean')throw invalid();
  const total=Number(rows[0].total_count);
  if(!Number.isSafeInteger(total)||total<0)throw invalid();
  if(rows.length===1&&rows[0].id===null){
   if((input.page-1)*input.pageSize<total)throw invalid();
   return {mappings:[],page:input.page,pageSize:input.pageSize,total};
  }
  const mappings=rows.map(r=>{
   if(typeof r.id!=='string'||!r.id||!same(r.tenant_id,tenant)||(r.company_id!==null&&!same(r.company_id,user.company_id))||r.total_count===null||r.total_count===undefined||Number(r.total_count)!==total||!Number.isSafeInteger(Number(r.row_version))||Number(r.row_version)<1||![0,1,true,false,'0','1'].includes(r.is_active))throw invalid();
   return {id:r.id,tenantId:r.tenant_id,companyId:r.company_id,externalSource:r.external_source,category:r.category,externalCode:r.external_code,internalCode:r.internal_code,isActive:Boolean(Number(r.is_active)),rowVersion:Number(r.row_version),updatedAt:r.updated_at,archivedAt:r.archived_at||null};
  });
  if(total<(input.page-1)*input.pageSize+mappings.length)throw invalid();
  return {mappings,page:input.page,pageSize:input.pageSize,total};
 });
}
