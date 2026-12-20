import {requestScopedDb} from '../../db-scoped-view.js';
import {saveAdminModuleChanges} from '../flags/flagsStore.js';
import {randomUUID} from 'node:crypto';
import {z} from 'zod';
import {isFlagActive} from '../flags/flagsCache.js';
const presets={office:{code:'SME_OFFICE',name:'General Office',start:'09:30',end:'18:30',mode:'FIRST_LAST',break:0},factory:{code:'SME_FACTORY',name:'Factory Shift',start:'08:00',end:'16:30',mode:'EVERY_PUNCH',break:30},field:{code:'SME_FIELD',name:'Field / Retail',start:'09:30',end:'18:30',mode:'SINGLE_PUNCH',break:0}};
const fail=(message,status=400)=>Object.assign(new Error(message),{status});
export function registerSetupApplyRoutes(app,{db,auth,wrap,audit}){
 app.post('/api/onboarding/enable-qr',auth,wrap(async(req,res)=>{
  if(!req.user.roles.includes('system_admin')||req.siteScope)throw fail('Company-wide system administrator access required.',403);
  const {rowVersion}=z.object({rowVersion:z.number().int().positive()}).strict().parse(req.body),company=req.user.company_id,tenant=req.user.tenant_id||req.user.home_company_id||company;
  const row=(await requestScopedDb(db,req.user).query('SELECT draft_json,row_version FROM onboarding_progress WHERE tenant_id=? AND company_id=?',[tenant,company]))[0];
  if(!row||Number(row.row_version)!==rowVersion)throw fail('Setup draft changed; reload first.',409);
  if(!JSON.parse(row.draft_json).enableQr)throw fail('Select and save optional QR kiosk first.');
  const flag=req.moduleState.byKey.MOD_QR_KIOSK;
  const result=await saveAdminModuleChanges(requestScopedDb(db,req.user),req,{scope:'company',companyId:company,changes:{MOD_QR_KIOSK:{enabled:true}},rowVersions:{MOD_QR_KIOSK:flag.rowVersion},reason:'Enable QR kiosk during onboarding'});
  res.status(result.status).json({enabled:true});
 }));
 app.post('/api/onboarding/apply-site-shift',auth,wrap(async(req,res)=>{
  if(!req.user.roles.includes('system_admin')||req.siteScope)throw fail('Company-wide system administrator access required.',403);
  const {rowVersion}=z.object({rowVersion:z.number().int().positive()}).strict().parse(req.body);
  const company=req.user.company_id,tenant=req.user.tenant_id||req.user.home_company_id||company;
  const result=await requestScopedDb(db,req.user).transaction(async q=>{
   await q('UPDATE companies SET name=name WHERE id=?',[company]);
   const row=(await q('SELECT * FROM onboarding_progress WHERE tenant_id=? AND company_id=?',[tenant,company]))[0];
   if(!row||Number(row.row_version)!==rowVersion)throw fail('Setup draft changed; reload before applying.',409);
   const steps=JSON.parse(row.completed_steps_json||'[]');if(steps.includes('site_shift'))throw fail('Site and shift were already created by this setup.',409);
   const d=JSON.parse(row.draft_json),preset=presets[d.shiftPreset];
   if(!preset||!String(d.siteName||'').trim())throw fail('Select a shift preset and enter a site name.');
   try{new Intl.DateTimeFormat('en',{timeZone:d.timeZone})}catch{throw fail('Enter a valid IANA time zone.')}
   const lat=Number(d.latitude),lon=Number(d.longitude),radius=Number(d.radius),accuracy=Number(d.accuracy);
   if(!String(d.latitude).trim()||!String(d.longitude).trim()||!Number.isFinite(lat)||Math.abs(lat)>90||!Number.isFinite(lon)||Math.abs(lon)>180||!Number.isInteger(radius)||radius<10||radius>10000||!Number.isInteger(accuracy)||accuracy<10||accuracy>2000)throw fail('Enter valid coordinates, radius (10–10000 m), and GPS accuracy (10–2000 m).');
   if(d.enableQr&&!isFlagActive(req.moduleState,'MOD_QR_KIOSK'))throw fail('Enable the entitled QR kiosk module in module settings first.',409);
   const exists=await q('SELECT id FROM sites WHERE company_id=? AND LOWER(name)=LOWER(?)',[company,d.siteName.trim()]);if(exists.length)throw fail('A site with this name already exists; use site administration to update it.',409);
   const shiftExists=await q('SELECT id FROM shift_masters WHERE company_id=? AND code=?',[company,preset.code]);if(shiftExists.length)throw fail('This preset shift code already exists; select or manage it in Shift Masters.',409);
   const now=new Date().toISOString(),siteId=randomUUID(),shiftId=randomUUID(),code=`SETUP_${siteId.replace(/-/g,'').slice(0,12).toUpperCase()}`;
   await q('INSERT INTO sites(id,company_id,code,name,site_type,time_zone,geofence_radius_m,latitude,longitude,require_geofence,require_selfie,status,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)',[siteId,company,code,d.siteName.trim(),'Branch Office',d.timeZone,radius,lat,lon,1,1,'Active',now]);
   await q('INSERT INTO site_time_zones(id,company_id,site_id,effective_from,time_zone,recorded_at,recorded_by) VALUES(?,?,?,?,?,?,?)',[randomUUID(),company,siteId,'0001-01-01',d.timeZone,now,req.user.id]);
   await q('INSERT INTO shift_masters(id,company_id,code,version,name,start_time,end_time,break_minutes,grace_minutes,half_day_minutes,min_present_minutes,overnight,capture_before_minutes,capture_after_minutes,min_rest_hours,site_id,punch_mode,auto_break_minutes,break_threshold_minutes,geofence_max_accuracy_m,row_version,status,created_at,created_by) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',[shiftId,company,preset.code,1,preset.name,preset.start,preset.end,preset.break,10,240,420,0,60,90,11,siteId,preset.mode,0,360,accuracy,1,'Active',now,req.user.id]);
   const effective=new Intl.DateTimeFormat('en-CA',{timeZone:d.timeZone,year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
   await q('INSERT INTO site_weekly_off_policies(id,company_id,site_id,effective_from,weekly_off_json,row_version,created_by,created_at) VALUES(?,?,?,?,?,?,?,?)',[randomUUID(),company,siteId,effective,JSON.stringify(d.weeklyOffDays??[0,6]),1,req.user.id,now]);
   steps.push('site_shift');await q('UPDATE onboarding_progress SET completed_steps_json=?,row_version=?,updated_at=? WHERE id=? AND row_version=?',[JSON.stringify(steps),rowVersion+1,now,row.id,rowVersion]);
   await audit(q,req.user,'onboarding.site_and_shift_created',siteId);
   return {siteId,shiftId,shiftCode:preset.code,rowVersion:rowVersion+1};
  });res.status(201).json(result);
 }));
}
