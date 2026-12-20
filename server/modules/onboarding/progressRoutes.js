import {requestScopedDb} from '../../db-scoped-view.js';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';

const draftSchema = z.object({
  companyName: z.string().max(150).default(''), timeZone: z.string().max(100).default('Asia/Kolkata'),
  currency: z.string().max(8).default('INR'), siteName: z.string().max(150).default(''),
  latitude: z.string().max(24).default(''), longitude: z.string().max(24).default(''),
  radius: z.string().max(10).default('100'), accuracy: z.string().max(10).default('100'),
  weeklyOffDays: z.array(z.number().int().min(0).max(6)).max(7).default([0,6]),
  enableQr: z.boolean().default(false), shiftPreset: z.enum(['office','factory','field']).default('office'),
  ownerEmail: z.string().max(200).default(''), ownerPhone: z.string().max(20).default(''),
}).strict();
const input = z.object({ currentStep: z.number().int().min(1).max(4), rowVersion: z.number().int().min(0), draft: draftSchema }).strict();
const denied = (req,res,next) => req.user.roles.includes('system_admin') && !req.siteScope ? next() : res.status(403).json({error:'Company-wide system administrator access required.'});

export function registerOnboardingProgressRoutes(app, {db,auth,wrap,audit}) {
  app.get('/api/onboarding/state', auth, denied, wrap(async (req,res) => {
    const tenant=req.user.tenant_id||req.user.home_company_id||req.user.company_id, company=req.user.company_id;
    const rows=await requestScopedDb(db,req.user).query('SELECT current_step,selected_profile,draft_json,row_version,is_completed FROM onboarding_progress WHERE tenant_id=? AND company_id=?',[tenant,company]);
    if (!rows.length) return res.json({currentStep:1,selectedProfile:'ATTENDANCE_LITE',rowVersion:0,draft:draftSchema.parse({})});
    const r=rows[0]; res.json({currentStep:r.current_step,selectedProfile:r.selected_profile,rowVersion:r.row_version,isCompleted:!!r.is_completed,draft:draftSchema.parse(JSON.parse(r.draft_json))});
  }));
  app.post('/api/onboarding/apply-company', auth, denied, wrap(async (req,res) => {
    if(req.siteScope) return res.status(403).json({error:'Company-wide access required.'});
    const {rowVersion}=z.object({rowVersion:z.number().int().positive()}).strict().parse(req.body);
    const tenant=req.user.tenant_id||req.user.home_company_id||req.user.company_id,company=req.user.company_id;
    await requestScopedDb(db,req.user).transaction(async q=>{
      await q('UPDATE companies SET name=name WHERE id=?',[company]);
      const row=(await q('SELECT draft_json,row_version FROM onboarding_progress WHERE tenant_id=? AND company_id=?',[tenant,company]))[0];
      if(!row||Number(row.row_version)!==rowVersion)throw Object.assign(new Error('Setup draft changed; reload before applying.'),{status:409});
      const d=draftSchema.parse(JSON.parse(row.draft_json));
      if(!d.companyName.trim()||!/^[A-Z]{3}$/.test(d.currency))throw Object.assign(new Error('Enter a company name and a three-letter currency code.'),{status:400});
      await q('UPDATE companies SET name=?,currency=? WHERE id=?',[d.companyName.trim(),d.currency,company]);
      await audit(q,req.user,'onboarding.company_applied',company);
    });
    res.json({applied:['Company name','Currency'],notice:'Site, shift, capture and digest settings require their own configuration.'});
  }));
  app.post('/api/onboarding/complete',auth,denied,wrap(async(req,res)=>{
    if(req.siteScope)return res.status(403).json({error:'Company-wide access required.'});
    const {rowVersion}=z.object({rowVersion:z.number().int().positive()}).strict().parse(req.body),company=req.user.company_id,tenant=req.user.tenant_id||req.user.home_company_id||company;
    await requestScopedDb(db,req.user).transaction(async q=>{await q('UPDATE companies SET name=name WHERE id=?',[company]);const row=(await q('SELECT * FROM onboarding_progress WHERE tenant_id=? AND company_id=?',[tenant,company]))[0];
      if(!row||Number(row.row_version)!==rowVersion)throw Object.assign(new Error('Setup changed; reload before completing.'),{status:409});
      if(!JSON.parse(row.completed_steps_json||'[]').includes('site_shift'))throw Object.assign(new Error('Create the site and shift before completing setup.'),{status:409});
      const d=draftSchema.parse(JSON.parse(row.draft_json)),c=(await q('SELECT name,currency FROM companies WHERE id=?',[company]))[0];
      if(c.name!==d.companyName.trim()||c.currency!==d.currency)throw Object.assign(new Error('Apply the saved company details first.'),{status:409});
      await q('UPDATE onboarding_progress SET is_completed=1,completed_by=?,completed_at=?,row_version=?,updated_at=? WHERE id=? AND row_version=?',[req.user.id,new Date().toISOString(),rowVersion+1,new Date().toISOString(),row.id,rowVersion]);await audit(q,req.user,'onboarding.completed',company);
    });res.json({rowVersion:rowVersion+1,isCompleted:true});
  }));
  app.put('/api/onboarding/state', auth, denied, wrap(async (req,res) => {
    const d=input.parse(req.body), tenant=req.user.tenant_id||req.user.home_company_id||req.user.company_id, company=req.user.company_id;
    const next=await requestScopedDb(db,req.user).transaction(async q => {
      const rows=await q('SELECT id,row_version FROM onboarding_progress WHERE tenant_id=? AND company_id=?',[tenant,company]);
      const now=new Date().toISOString();
      if (!rows.length) {
        if (d.rowVersion!==0) throw Object.assign(new Error('Setup draft changed; reload before saving.'),{status:409,code:'VERSION_CONFLICT'});
        await q('INSERT INTO onboarding_progress(id,tenant_id,company_id,current_step,draft_json,row_version,updated_at) VALUES(?,?,?,?,?,?,?)',[randomUUID(),tenant,company,d.currentStep,JSON.stringify(d.draft),1,now]);
      } else {
        if (Number(rows[0].row_version)!==d.rowVersion) throw Object.assign(new Error('Setup draft changed; reload before saving.'),{status:409,code:'VERSION_CONFLICT'});
        await q('UPDATE onboarding_progress SET current_step=?,draft_json=?,row_version=?,updated_at=? WHERE id=? AND row_version=?',[d.currentStep,JSON.stringify(d.draft),d.rowVersion+1,now,rows[0].id,d.rowVersion]);
      }
      await audit(q,req.user,'onboarding.draft_saved',company);
      return d.rowVersion+1;
    });
    res.json({rowVersion:next});
  }));
}
