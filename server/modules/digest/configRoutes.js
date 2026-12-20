import {digestForScope,shouldSkipDigest} from './scope.js';
import {siteWeeklyOff} from '../onboarding/siteWeeklyOff.js';
import {runWhatsAppTick} from './whatsappRoutes.js';
import {randomUUID,createHash} from 'node:crypto';
import {z} from 'zod';
import {loadMergedModuleFlags,isFlagActive} from '../flags/flagsCache.js';
import {sendDirectSmtpEmail} from '../../analytics-alerts.js';
import {computeDigest} from './previewRoutes.js';
import {scheduledCompanyDb} from './scheduledCompanyDb.js';
import {discover} from '../../bootstrap-discovery.js';

const input=z.object({siteId:z.string().uuid().nullable(),enabled:z.boolean(),sendTime:z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),includeWeekOffs:z.boolean(),email:z.string().trim().email().max(200),optedIn:z.literal(true),rowVersion:z.number().int().min(0)}).strict();
const forbidden=(req,res)=>req.siteScope ? (res.status(403).json({error:'Company-wide access required.'}),true) : false;
const getConfig=async(db,tenant,company)=> (await db.query('SELECT * FROM digest_configs WHERE tenant_id=? AND company_id=?',[tenant,company]))[0];
function present(r){if(!r)return null;const recipient=JSON.parse(r.recipients_json)[0]||{};return {siteId:r.site_id,enabled:!!r.is_enabled,sendTime:r.send_time_local,includeWeekOffs:!!r.include_week_offs,email:recipient.email||'',optedIn:recipient.optedIn===true,rowVersion:Number(r.row_version)};}
export function registerDigestConfigRoutes(app,{db,auth,can,wrap,requireModule,audit}){
 const access=[auth,requireModule(db,'MOD_ALERTS_DIGEST'),can('company.configure')];
 app.get('/api/digest/config',...access,wrap(async(req,res)=>{if(forbidden(req,res))return;const result=await db.scopedTransaction(req.user,q=>getConfig({query:q},req.user.tenant_id||req.user.home_company_id||req.user.company_id,req.user.company_id));res.json(present(result))}));
 app.put('/api/digest/config',...access,wrap(async(req,res)=>{
  if(forbidden(req,res))return;const d=input.parse(req.body),company=req.user.company_id,tenant=req.user.tenant_id||req.user.home_company_id||company;
  const result=await db.scopedTransaction(req.user,async q=>{
   const site=d.siteId?(await q("SELECT id,time_zone FROM sites WHERE company_id=? AND id=? AND status='Active'",[company,d.siteId]))[0]:{time_zone:'Asia/Kolkata'};if(!site)throw Object.assign(new Error('Select an active authorized site.'),{status:400});
   await q('UPDATE companies SET name=name WHERE id=?',[company]);
   const existing=(await q('SELECT id,row_version FROM digest_configs WHERE tenant_id=? AND company_id=?',[tenant,company]))[0];const now=new Date().toISOString();
   if(Number(existing?.row_version||0)!==d.rowVersion)throw Object.assign(new Error('Digest settings changed. Reload and try again.'),{status:409});
   const prior=existing ? (JSON.parse((await q('SELECT recipients_json FROM digest_configs WHERE id=?',[existing.id]))[0].recipients_json)[0]||{}) : {}; const recipients=JSON.stringify([{...prior,email:d.email.toLowerCase(),optedIn:true}]);
   if(existing)await q('UPDATE digest_configs SET site_id=?,is_enabled=?,send_time_local=?,time_zone=?,include_week_offs=?,email_enabled=1,recipients_json=?,row_version=?,updated_by=?,updated_at=? WHERE id=? AND row_version=?',[d.siteId,+d.enabled,d.sendTime,site.time_zone,+d.includeWeekOffs,recipients,d.rowVersion+1,req.user.id,now,existing.id,d.rowVersion]);
   else await q('INSERT INTO digest_configs(id,tenant_id,company_id,site_id,is_enabled,send_time_local,time_zone,include_week_offs,email_enabled,recipients_json,row_version,updated_by,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)',[randomUUID(),tenant,company,d.siteId,+d.enabled,d.sendTime,site.time_zone,+d.includeWeekOffs,1,recipients,1,req.user.id,now]);
   await audit(q,req.user,'digest.configuration_changed',company);
   return getConfig({query:q},tenant,company);
  });res.json(present(result));
 }));
 app.get('/api/digest/history',...access,wrap(async(req,res)=>{if(forbidden(req,res))return;const page=z.coerce.number().int().min(1).default(1).parse(req.query.page),pageSize=Math.min(100,z.coerce.number().int().min(1).default(25).parse(req.query.pageSize));const company=req.user.company_id,tenant=req.user.tenant_id||req.user.home_company_id||company;const result=await db.scopedTransaction(req.user,async q=>{const rows=await q('SELECT digest_date_local,channel,recipient_masked,provider,status,error_summary,sent_at FROM digest_delivery_logs WHERE tenant_id=? AND company_id=? ORDER BY digest_date_local DESC,id DESC LIMIT ? OFFSET ?',[tenant,company,pageSize,(page-1)*pageSize]);const total=await q('SELECT COUNT(*) AS n FROM digest_delivery_logs WHERE tenant_id=? AND company_id=?',[tenant,company]);return {items:rows,total:Number(total[0].n),page,pageSize}});res.json(result);}));
}
function localParts(now,zone){const parts=new Intl.DateTimeFormat('en-CA',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(now);const m=Object.fromEntries(parts.map(p=>[p.type,p.value]));return {date:`${m.year}-${m.month}-${m.day}`,time:`${m.hour}:${m.minute}`};}
function mask(email){const [name,domain]=email.split('@');return `${name.slice(0,1)}***@${domain}`;}
export async function runDigestTick(db,{now=new Date(),send=sendDirectSmtpEmail}={}){
 const candidates=await discover(db,'digestEmail');
 for(const candidate of candidates){try{
  const scoped=scheduledCompanyDb(db,candidate.company_id);
  await runEmailCompany(scoped,candidate,now,send);
 }catch(e){console.error('Digest scheduler:',e.message);}}
}
async function runEmailCompany(db,candidate,now,send){
  const c=(await db.query('SELECT * FROM digest_configs WHERE id=? AND company_id=? AND is_enabled=1 AND email_enabled=1',[candidate.id,candidate.company_id]))[0];if(!c)return;
  await db.assertStoredTenant(c.tenant_id);
  const flags=await loadMergedModuleFlags(db,c.tenant_id,c.company_id);if(!isFlagActive(flags,'MOD_ALERTS_DIGEST'))return;
  const site=c.site_id?(await db.query("SELECT time_zone FROM sites WHERE id=? AND company_id=? AND status='Active'",[c.site_id,c.company_id]))[0]:{time_zone:c.time_zone||'Asia/Kolkata'};if(!site)return;
  const {date,time}=localParts(now,site.time_zone);if(time<c.send_time_local)return;
  if(!c.include_week_offs&&await shouldSkipDigest(db,c.company_id,c.site_id,date))return;
  const digest=await digestForScope(db,c.company_id,c.site_id,date,flags,c.time_zone);
  for(const recipient of JSON.parse(c.recipients_json)){if(recipient.optedIn!==true||!z.string().email().safeParse(recipient.email).success)continue;
   const id=randomUUID(),key=createHash('sha256').update([c.company_id,date,'EMAIL',recipient.email.toLowerCase()].join('|')).digest('hex');
   try{await db.query('INSERT INTO digest_delivery_logs(id,tenant_id,company_id,site_id,digest_date_local,channel,recipient_masked,provider,idempotency_key,status) VALUES(?,?,?,?,?,?,?,?,?,?)',[id,c.tenant_id,c.company_id,c.site_id,date,'EMAIL',mask(recipient.email),'SMTP',key,'CLAIMED']);}catch(e){const duplicate=await db.query('SELECT id FROM digest_delivery_logs WHERE tenant_id=? AND idempotency_key=?',[c.tenant_id,key]);if(duplicate.length)continue;throw e;}
   let result;try{result=await send(db,c.company_id,{to:recipient.email,subject:digest.rendered.subject,summary:digest.rendered.text,eventType:'daily_owner_digest'});}catch{result={sent:false,detail:'Delivery failed.'};}
   await db.query('UPDATE digest_delivery_logs SET status=?,error_summary=?,sent_at=? WHERE id=? AND tenant_id=?',[result.sent?'SENT':'FAILED',result.sent?null:'Delivery failed; check SMTP configuration.',result.sent?new Date().toISOString():null,id,c.tenant_id]);
  }
}
export function startDigestScheduler(db){if(process.env.NODE_ENV==='test')return()=>{};let running=false;const tick=async()=>{if(running)return;running=true;try{await runDigestTick(db);await runWhatsAppTick(db)}catch(err){console.error('[inAttend] Digest scheduler tick error:',err?.message||err)}finally{running=false}};const timer=setInterval(()=>void tick(),60000);timer.unref();return()=>clearInterval(timer);}

