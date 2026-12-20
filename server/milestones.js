import {z} from 'zod';
const validDay=z.string().regex(/^\d{2}-\d{2}$/).refine(v=>{const d=new Date(`2000-${v}T00:00:00.000Z`);return Number.isFinite(+d)&&d.toISOString().slice(5,10)===v},'Enter a valid month and day.');
const date=z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(v=>{const d=new Date(v+'T00:00:00.000Z');return Number.isFinite(+d)&&d.toISOString().slice(0,10)===v},'Invalid date.');
const fail=(message,status)=>Object.assign(new Error(message),{status});
export function registerMilestones(app,{db,auth,can,wrap,audit}){
 app.put('/api/employees/:id/birthday',auth,can('people.write'),wrap(async(req,res)=>{const d=z.object({birthday:validDay.nullable()}).parse(req.body),id=z.string().uuid().parse(req.params.id);await db.scopedTransaction(req.user,async q=>{const employee=await q('SELECT id FROM employees WHERE company_id=? AND id=?',[req.user.company_id,id]);if(!employee.length)throw fail('Employee not found.',404);await q('UPDATE employees SET birthday_mmdd=? WHERE id=? AND company_id=?',[d.birthday,id,req.user.company_id]);await audit(q,req.user,'employee.birthday_updated',id)});res.status(204).end()}));
 app.get('/api/self/team-milestones',auth,wrap(async(req,res)=>{
  const from=date.parse(req.query.from),max=new Date(Date.parse(from+'T00:00:00.000Z')+30*86400000).toISOString().slice(0,10),c=req.user.company_id;
  const team=await db.scopedTransaction(req.user,async q=>{
   const linked=await q('SELECT e.id FROM employee_accounts a JOIN employees e ON e.id=a.employee_id AND e.company_id=a.company_id WHERE a.user_id=? AND a.company_id=? AND e.status=?',[req.user.id,c,'Active']);if(!linked.length)throw fail('No active employee is linked to this account.',403);
   const me=linked[0].id,manager=await q('SELECT manager_employee_id FROM reporting_lines WHERE company_id=? AND employee_id=?',[c,me]),managerId=manager[0]?.manager_employee_id||'-';
   return q('SELECT DISTINCT e.id,e.display_name,e.birthday_mmdd,em.start_date FROM employees e JOIN employments em ON em.employee_id=e.id AND em.company_id=e.company_id AND em.end_date IS NULL AND em.start_date<=? WHERE e.company_id=? AND e.status=? AND (e.id=? OR e.id IN (SELECT r.employee_id FROM reporting_lines r WHERE r.company_id=? AND (r.manager_employee_id=? OR r.manager_employee_id=?)))',[from,c,'Active',managerId,c,managerId,me]);
  });
  const events=[];for(const x of team){for(let y=Number(from.slice(0,4));y<=Number(max.slice(0,4));y++){for(const [type,md] of [['birthday',x.birthday_mmdd],['anniversary',x.start_date.slice(5)]]){if(!md)continue;const when=`${y}-${md}`,parsed=new Date(when+'T00:00:00.000Z');if(!Number.isFinite(+parsed)||parsed.toISOString().slice(0,10)!==when||when<from||when>max)continue;const years=y-Number(x.start_date.slice(0,4));if(type==='anniversary'&&years<1)continue;events.push({employeeId:x.id,name:x.display_name,type,date:when,...(type==='anniversary'?{years}:{})})}}}
  events.sort((a,b)=>a.date.localeCompare(b.date)||a.name.localeCompare(b.name));res.json({events,windowDays:30});
 }));
}
