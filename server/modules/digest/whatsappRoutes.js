import {digestForScope,shouldSkipDigest} from './scope.js';
import {siteWeeklyOff} from '../onboarding/siteWeeklyOff.js';
import {randomUUID,createHash} from 'node:crypto';
import {z} from 'zod';
import {encryptSecret} from '../../crypto-vault.js';
import {isFlagActive,loadMergedModuleFlags} from '../flags/flagsCache.js';
import {computeDigest} from './previewRoutes.js';
import {deliverWhatsApp} from './whatsappDelivery.js';
import {scheduledCompanyDb} from './scheduledCompanyDb.js';
import {discover} from '../../bootstrap-discovery.js';
const input=z.object({enabled:z.boolean(),provider:z.enum(['MOCK','META_CLOUD_API','AISENSY_BSP']),phone:z.string().regex(/^\+[1-9]\d{7,14}$/),name:z.string().trim().min(1).max(100),template:z.string().regex(/^[a-zA-Z0-9_]{1,128}$/),phoneNumberId:z.string().regex(/^\d{5,30}$/).or(z.literal('')),secret:z.string().max(4096).default(''),utilityConfirmed:z.literal(true),optedIn:z.literal(true),rowVersion:z.number().int().positive()}).strict();
export function registerWhatsAppRoutes(app,{db,auth,can,wrap,requireModule,audit}){
 const access=[auth,requireModule(db,'MOD_ALERTS_DIGEST'),can('company.configure')];
 app.get('/api/digest/whatsapp',...access,wrap(async(req,res)=>{if(req.siteScope)return res.status(403).json({error:'Company-wide access required.'});const row=await db.scopedTransaction(req.user,async q=>(await q('SELECT * FROM digest_configs WHERE tenant_id=? AND company_id=?',[req.user.tenant_id||req.user.home_company_id||req.user.company_id,req.user.company_id]))[0]);if(!row)return res.json(null);const recipient=JSON.parse(row.recipients_json)[0]||{};res.json({enabled:!!row.whatsapp_enabled,provider:row.whatsapp_provider,phone:recipient.phoneE164||'',name:recipient.name||'Owner',template:row.whatsapp_template_name||'',phoneNumberId:row.whatsapp_phone_number_id||'',hasSecret:!!row.whatsapp_secret_ciphertext,rowVersion:Number(row.row_version)});}));
 app.put('/api/digest/whatsapp',...access,wrap(async(req,res)=>{if(req.siteScope)return res.status(403).json({error:'Company-wide access required.'});const d=input.parse(req.body),company=req.user.company_id,tenant=req.user.tenant_id||req.user.home_company_id||company;
  await db.scopedTransaction(req.user,async q=>{await q('UPDATE companies SET name=name WHERE id=?',[company]);const row=(await q('SELECT * FROM digest_configs WHERE tenant_id=? AND company_id=?',[tenant,company]))[0];if(!row||Number(row.row_version)!==d.rowVersion)throw Object.assign(new Error('Save the email schedule first, or reload changed settings.'),{status:409});
   if(d.enabled&&d.provider!=='MOCK'&&!process.env.INATTEND_SECRET_KEY)throw Object.assign(new Error('Set INATTEND_SECRET_KEY before configuring a live provider.'),{status:400});
   const secret=d.secret?encryptSecret(d.secret):(row.whatsapp_provider===d.provider?row.whatsapp_secret_ciphertext:null);if(d.enabled&&d.provider!=='MOCK'&&!secret)throw Object.assign(new Error('Provider credential is required.'),{status:400});
   if(d.enabled&&d.provider==='META_CLOUD_API'&&!d.phoneNumberId)throw Object.assign(new Error('Meta phone number ID is required.'),{status:400});
   const recipient=JSON.parse(row.recipients_json)[0]||{};Object.assign(recipient,{phoneE164:d.phone,name:d.name,optedIn:true});
   await q('UPDATE digest_configs SET whatsapp_enabled=?,whatsapp_provider=?,whatsapp_template_name=?,whatsapp_phone_number_id=?,whatsapp_secret_ciphertext=?,recipients_json=?,row_version=?,updated_by=?,updated_at=? WHERE id=? AND row_version=?',[+d.enabled,d.provider,d.template,d.phoneNumberId||null,secret||null,JSON.stringify([recipient]),d.rowVersion+1,req.user.id,new Date().toISOString(),row.id,d.rowVersion]);await audit(q,req.user,'digest.whatsapp_configuration_changed',company);
  });res.json({rowVersion:d.rowVersion+1});
 }));
}
function local(now,zone){const p=Object.fromEntries(new Intl.DateTimeFormat('en-CA',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(now).map(v=>[v.type,v.value]));return {date:`${p.year}-${p.month}-${p.day}`,time:`${p.hour}:${p.minute}`}}
export async function runWhatsAppTick(db,{now=new Date(),deliver=deliverWhatsApp}={}){
 const candidates=await discover(db,'digestWhatsapp');
 for(const candidate of candidates)try{
  await runWhatsAppCompany(scheduledCompanyDb(db,candidate.company_id),candidate,now,deliver);
 }catch(e){console.error('WhatsApp digest scheduler:',e.message)}
}
async function runWhatsAppCompany(db,candidate,now,deliver){
  const c=(await db.query('SELECT * FROM digest_configs WHERE id=? AND company_id=? AND is_enabled=1 AND whatsapp_enabled=1',[candidate.id,candidate.company_id]))[0];if(!c)return;
  await db.assertStoredTenant(c.tenant_id);
  const flags=await loadMergedModuleFlags(db,c.tenant_id,c.company_id);if(!isFlagActive(flags,'MOD_ALERTS_DIGEST'))return;
  const site=c.site_id?(await db.query("SELECT time_zone FROM sites WHERE id=? AND company_id=? AND status='Active'",[c.site_id,c.company_id]))[0]:{time_zone:c.time_zone||'Asia/Kolkata'};if(!site)return;
  const {date,time}=local(now,site.time_zone);if(time<c.send_time_local)return;
  if(!c.include_week_offs&&await shouldSkipDigest(db,c.company_id,c.site_id,date))return;
  const digest=await digestForScope(db,c.company_id,c.site_id,date,flags,c.time_zone);
  for(const recipient of JSON.parse(c.recipients_json)){if(recipient.optedIn!==true||!/^\+[1-9]\d{7,14}$/.test(recipient.phoneE164||''))continue;
   const id=randomUUID(),key=createHash('sha256').update([c.company_id,c.site_id,date,'WHATSAPP',recipient.phoneE164].join('|')).digest('hex');
   try{await db.query('INSERT INTO digest_delivery_logs(id,tenant_id,company_id,site_id,digest_date_local,channel,recipient_masked,provider,idempotency_key,status) VALUES(?,?,?,?,?,?,?,?,?,?)',[id,c.tenant_id,c.company_id,c.site_id,date,'WHATSAPP',`***${recipient.phoneE164.slice(-4)}`,c.whatsapp_provider,key,'CLAIMED']);}catch(e){if((await db.query('SELECT id FROM digest_delivery_logs WHERE tenant_id=? AND idempotency_key=?',[c.tenant_id,key])).length)continue;throw e;}
   let result;try{result=await deliver(c,recipient,digest)}catch{result={status:'FAILED'}}
   await db.query('UPDATE digest_delivery_logs SET status=?,estimated_unit_cost_inr=?,provider_message_id=?,error_summary=?,sent_at=? WHERE id=? AND tenant_id=?',[result.status,result.cost??null,result.providerId??null,result.status==='FAILED'?'Delivery failed; check provider configuration.':null,['SENT','MOCK_SENT'].includes(result.status)?new Date().toISOString():null,id,c.tenant_id]);
  }
}
