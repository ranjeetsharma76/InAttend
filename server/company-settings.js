import { z } from 'zod';

// Per-company feature switches (spec sections 07, 08, 11, 14). Stored in company_settings.data.features with history.
// Payroll modes other than attendance-only need a payroll module that does not exist yet, so they cannot be selected.
export const DEFAULT_FEATURES={leave:true,payrollMode:'attendance_only',setupMode:'simple'};
export const PAYROLL_MODES=['attendance_only','external','basic','full'];
const AVAILABLE_PAYROLL_MODES=['attendance_only'];
const fail=(message,status)=>Object.assign(new Error(message),{status});

// API paths that belong to the Leave feature. When Leave is off they return 403 for everyone.
const LEAVE_PREFIXES=['/api/leave','/api/self/leave','/api/team/leave','/api/self/holidays','/api/team/holidays','/api/optional-holidays','/api/self/calendar'];
export const leaveRoute=path=>LEAVE_PREFIXES.some(p=>path===p||path.startsWith(p+'/')||path.startsWith(p+'-'));

async function readSettings(q,companyId){const rows=await q('SELECT data FROM company_settings WHERE company_id=?',[companyId]);try{return {exists:rows.length>0,data:rows.length?JSON.parse(rows[0].data):{}}}catch{return {exists:rows.length>0,data:{}}}}
export async function loadFeatures(db,companyId){const {data}=await readSettings(db.query,companyId);return {...DEFAULT_FEATURES,...(data.features||{})}}

export function registerCompanySettings(app,{db,auth,can,wrap,audit}){
  app.get('/api/org/features',auth,wrap(async(req,res)=>{
    const {data}=await readSettings(db.query,req.user.company_id);
    res.json({features:{...DEFAULT_FEATURES,...(data.features||{})},payrollModes:PAYROLL_MODES.map(id=>({id,available:AVAILABLE_PAYROLL_MODES.includes(id)})),history:(data.featureHistory||[]).slice(-20).reverse()});
  }));
  app.put('/api/org/features',auth,can('company.configure'),wrap(async(req,res)=>{
    const d=z.object({leave:z.boolean().optional(),payrollMode:z.enum(PAYROLL_MODES).optional(),setupMode:z.enum(['simple','advanced']).optional(),reason:z.string().trim().min(1).max(500)}).parse(req.body);
    if(d.payrollMode&&!AVAILABLE_PAYROLL_MODES.includes(d.payrollMode))throw fail('That payroll mode needs the payroll module, which is not available yet.',400);
    await db.transaction(async q=>{
      const c=req.user.company_id,{exists,data}=await readSettings(q,c),current={...DEFAULT_FEATURES,...(data.features||{})};
      // Compatibility review: Leave cannot be switched off while requests are still waiting for a decision.
      if(d.leave===false&&current.leave){
        const pending=await q('SELECT (SELECT COUNT(*) FROM leave_requests WHERE company_id=? AND status=?) AS leave,(SELECT COUNT(*) FROM holiday_requests WHERE company_id=? AND status=?) AS holidays',[c,'Pending',c,'Pending']);
        const n=Number(pending[0].leave)+Number(pending[0].holidays);
        if(n)throw fail(`Decide or withdraw ${n} pending leave or holiday request(s) before turning Leave off. Balances and history are kept.`,409);
      }
      const next={...current,...Object.fromEntries(Object.entries(d).filter(([k,v])=>k!=='reason'&&v!==undefined))};
      const changes=Object.keys(next).filter(k=>next[k]!==current[k]).map(k=>({feature:k,from:current[k],to:next[k]}));
      if(!changes.length)return;
      data.features=next;data.featureHistory=[...(data.featureHistory||[]),{at:new Date().toISOString(),by:req.user.display_name,changes,reason:d.reason}].slice(-100);
      const now=new Date().toISOString();
      if(exists)await q('UPDATE company_settings SET data=?,updated_at=?,updated_by=? WHERE company_id=?',[JSON.stringify(data),now,req.user.id,c]);
      else await q('INSERT INTO company_settings(company_id,data,updated_at,updated_by) VALUES(?,?,?,?)',[c,JSON.stringify(data),now,req.user.id]);
      await audit(q,req.user,'company.features_updated',c);
    });
    res.status(204).end();
  }));
}
