import {z} from 'zod';
import {getEffectiveManagerEmployeeIds} from '../../security-governance.js';
import {neutralizeCsvCell} from '../../../shared/imports/csvUtils.js';
import {loadEffectiveSiteDayMap,siteLocalDayExpr} from '../../site-scope.js';

const fail=(message,status=400)=>Object.assign(new Error(message),{status});
const csvHeaders=['Employee Code','Full Name','Site','Department','Designation','Status'];
const schema=z.object({
 page:z.coerce.number().int().min(1).default(1),pageSize:z.coerce.number().int().min(1).max(200).default(50),
 q:z.string().trim().max(120).optional(),search:z.string().trim().max(120).optional(),
 status:z.enum(['All','Active','Inactive','Separated','Preboarding']).default('All'),siteId:z.string().uuid().optional(),departmentId:z.string().uuid().optional(),
 sortBy:z.enum(['name','number','status']).default('name'),sortDir:z.enum(['asc','desc']).default('asc'),
 ids:z.string().max(8000).optional(),workspace:z.string().optional(),
});

export function registerDirectoryRoutes(app,{db,auth,wrap}){
 const list=options=>wrap(async(req,res)=>{
  const d=schema.parse(req.query),user=req.user,c=user.company_id;
  const result=await db.scopedTransaction(user,async q=>{
  const empty=()=>options==='export'?{csv:csvHeaders.map(neutralizeCsvCell).join(',')+'\r\n'}:{payload:options==='summary'?{total:0,missingDepartment:0,missingDesignation:0,active:0,preboarding:0,separated:0}:options==='facets'?{sites:[],departments:[]}:{items:[],total:0,page:d.page,pageSize:d.pageSize,totalPages:0,hasMore:false}};
  const manager=user.roles.includes('manager')&&(d.workspace==='manager'||!user.permissions.includes('people.read'));
  const grants=user.sitePermissions?.['people.read']||[];
  if(!manager&&!user.permissions.includes('people.read')&&!grants.length)throw fail('Not permitted.',403);
  if(!manager&&!user.permissions.includes('people.read')&&!['sqlite','mssql'].includes(db.provider))throw fail('Site-scoped directory requires a verified provider.',409);
  const scopedSite=!manager&&!user.permissions.includes('people.read');
  const today=new Date().toISOString().slice(0,10),instant=new Date().toISOString();
  const tzMap=scopedSite?await loadEffectiveSiteDayMap(q,c,instant):null;
  const sxDay=scopedSite?siteLocalDayExpr('sx.id',tzMap):null;
  const esDay=scopedSite?siteLocalDayExpr('es.id',tzMap):null;
  const where=['e.company_id=?'],args=[...(scopedSite?[...sxDay.params,...sxDay.params,...sxDay.params,...sxDay.params]:[today,today,today,today]),c];
  if(manager){
   const links=await q("SELECT a.employee_id FROM employee_accounts a JOIN employees e ON e.id=a.employee_id AND e.company_id=a.company_id WHERE a.company_id=? AND a.user_id=? AND e.status='Active'",[c,user.id]);
   if(!links.length)return empty();
   const roots=await getEffectiveManagerEmployeeIds(q,c,links[0].employee_id);
   if(roots.length>5000)throw fail('Too many reporting roots; narrow the directory scope.',422);
   if(roots.some(id=>!/^[-a-f0-9]{36}$/i.test(id)))throw fail('Invalid reporting root.',422);
   const ids=roots.map(id=>`'${id}'`).join(','),branches=[];
   for(let level=1;level<=4;level++){
    let sql='SELECT r'+level+'.employee_id FROM reporting_lines r1';
    for(let i=2;i<=level;i++)sql+=` JOIN reporting_lines r${i} ON r${i}.company_id=r1.company_id AND r${i}.manager_employee_id=r${i-1}.employee_id`;
    branches.push(sql+` WHERE r1.company_id=? AND r1.manager_employee_id IN (${ids})`);args.push(c);
   }
   where.push(`e.id IN (${branches.join(' UNION ')}) AND e.id NOT IN (${ids})`);
  }else if(!user.permissions.includes('people.read')){
   where.push(`a.site_id IN (${grants.map(()=>'?').join(',')})`);args.push(...grants);
   where.push(`EXISTS (SELECT 1 FROM employments em JOIN sites es ON es.id=a.site_id AND es.company_id=e.company_id WHERE em.id=a.employment_id AND em.company_id=e.company_id AND em.start_date<=${esDay.sql} AND (em.end_date IS NULL OR em.end_date>=${esDay.sql}))`);args.push(...esDay.params,...esDay.params);
   where.push(`(SELECT COUNT(*) FROM employee_assignments x JOIN sites sx ON sx.id=x.site_id AND sx.company_id=x.company_id WHERE x.company_id=e.company_id AND x.employee_id=e.id AND x.effective_from<=${sxDay.sql} AND (x.effective_to IS NULL OR x.effective_to>=${sxDay.sql}))=1`);args.push(...sxDay.params,...sxDay.params);
  }
  if(d.status!=='All'){where.push('e.status=?');args.push(d.status)}
  if(d.siteId){where.push('a.site_id=?');args.push(d.siteId)}
  if(d.departmentId){where.push('a.department_id=?');args.push(d.departmentId)}
  const search=(d.search||d.q||'').toLowerCase();
  if(search){where.push('(LOWER(e.display_name) LIKE ? OR LOWER(e.employee_number) LIKE ? OR LOWER(e.email) LIKE ? OR LOWER(s.name) LIKE ? OR LOWER(dp.name) LIKE ?)');args.push(...Array(5).fill(`%${search}%`))}
  let hydrationCount=0;
  if(d.ids){const ids=d.ids.split(',').filter(Boolean);if(ids.length>200||ids.some(id=>!z.string().uuid().safeParse(id).success))throw fail('Select at most 200 valid employee IDs.');if(!ids.length)throw fail('Invalid employee IDs.');hydrationCount=ids.length;where.push(`e.id IN (${ids.map(()=>'?').join(',')})`);args.push(...ids)}
  const day=alias=>scopedSite?`(SELECT ${sxDay.sql} FROM sites sx WHERE sx.id=${alias}.site_id AND sx.company_id=${alias}.company_id)`:'?';
  const from=`FROM employees e LEFT JOIN employee_assignments a ON a.company_id=e.company_id AND a.employee_id=e.id AND a.effective_from<=${day('a')} AND (a.effective_to IS NULL OR a.effective_to>=${day('a')}) AND NOT EXISTS (SELECT 1 FROM employee_assignments x WHERE x.company_id=a.company_id AND x.employee_id=a.employee_id AND x.effective_from<=${day('x')} AND (x.effective_to IS NULL OR x.effective_to>=${day('x')}) AND (x.effective_from>a.effective_from OR (x.effective_from=a.effective_from AND x.id>a.id))) LEFT JOIN sites s ON s.company_id=e.company_id AND s.id=a.site_id LEFT JOIN org_masters dp ON dp.company_id=e.company_id AND dp.id=a.department_id LEFT JOIN org_masters dg ON dg.company_id=e.company_id AND dg.id=a.designation_id`;
  const condition=where.join(' AND '),total=Number((await q(`SELECT COUNT(DISTINCT e.id) AS n ${from} WHERE ${condition}`,args))[0].n);
  if(options==='facets'){
   const rows=await q(`SELECT DISTINCT a.site_id,s.name AS site_name,a.department_id,dp.name AS department_name ${from} WHERE ${condition}`,args);
   const unique=(key,label)=>[...new Map(rows.filter(r=>r[key]&&r[label]).map(r=>[r[key],{id:r[key],name:r[label]}])).values()].sort((a,b)=>a.name.localeCompare(b.name));
   return {payload:{sites:unique('site_id','site_name'),departments:unique('department_id','department_name')}};
  }
  if(options==='summary'){const row=(await q(`SELECT SUM(CASE WHEN dp.name IS NULL THEN 1 ELSE 0 END) AS missing_department,SUM(CASE WHEN dg.name IS NULL THEN 1 ELSE 0 END) AS missing_designation,SUM(CASE WHEN e.status='Active' THEN 1 ELSE 0 END) AS active_count,SUM(CASE WHEN e.status='Preboarding' THEN 1 ELSE 0 END) AS preboarding_count,SUM(CASE WHEN e.status='Separated' THEN 1 ELSE 0 END) AS separated_count ${from} WHERE ${condition}`,args))[0];return {payload:{total,missingDepartment:Number(row?.missing_department||0),missingDesignation:Number(row?.missing_designation||0),active:Number(row?.active_count||0),preboarding:Number(row?.preboarding_count||0),separated:Number(row?.separated_count||0)}}}
  const order={name:'e.display_name',number:'e.employee_number',status:'e.status'}[d.sortBy],direction=d.sortDir==='desc'?'DESC':'ASC';
  const fields=options===true?'e.id,e.employee_number,e.display_name':'e.id,e.employee_number,e.display_name,e.email,e.status,s.name AS site_name,dp.name AS department_name,dg.name AS designation_name';
  if(options==='export'){
   if(total>10000)throw fail('Directory export is too large; narrow the filters.',422);
   const lines=[csvHeaders];
   for(let offset=0;offset<total;offset+=200){
    const rows=await q(`SELECT ${fields} ${from} WHERE ${condition} ORDER BY ${order} ${direction},e.id ASC LIMIT ? OFFSET ?`,[...args,200,offset]);
    lines.push(...rows.map(r=>[r.employee_number,r.display_name,r.site_name,r.department_name,r.designation_name,r.status]));
   }
   return {csv:lines.map(row=>row.map(neutralizeCsvCell).join(',')).join('\r\n')+'\r\n'};
  }
  const pageSize=hydrationCount&&req.query.pageSize===undefined?hydrationCount:d.pageSize;
  const items=await q(`SELECT ${fields} ${from} WHERE ${condition} ORDER BY ${order} ${direction},e.id ASC LIMIT ? OFFSET ?`,[...args,pageSize,(d.page-1)*pageSize]);
  const totalPages=Math.ceil(total/pageSize);return {payload:{items,total,page:d.page,pageSize,totalPages,hasMore:d.page<totalPages}};
  });
  if('csv' in result)return res.type('text/csv').attachment('site-employees.csv').send(result.csv);
  res.json(result.payload);
 });
 app.get('/api/directory',auth,list(false));app.get('/api/directory/options',auth,list(true));app.get('/api/directory/summary',auth,list('summary'));app.get('/api/directory/facets',auth,list('facets'));app.get('/api/directory/export.csv',auth,list('export'));
}
