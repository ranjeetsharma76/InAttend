import {digestForScope} from './scope.js';
import {randomUUID,createHash} from 'node:crypto';
import {z} from 'zod';
import {computeDigest} from './previewRoutes.js';
import {sendDirectSmtpEmail} from '../../analytics-alerts.js';
import {deliverWhatsApp} from './whatsappDelivery.js';
import {requestScopedDb} from '../../db-scoped-view.js';
export function registerDigestTestRoutes(app,{db,auth,can,wrap,requireModule,audit}){
 app.post('/api/digest/send-test',auth,requireModule(db,'MOD_ALERTS_DIGEST'),can('company.configure'),wrap(async(req,res)=>{
  if(req.siteScope)return res.status(403).json({error:'Company-wide access required.'});
  const {channel}=z.object({channel:z.enum(['EMAIL','WHATSAPP'])}).strict().parse(req.body);
  const supplied=String(req.get('Idempotency-Key')||'').trim();if(!/^[a-zA-Z0-9_-]{16,128}$/.test(supplied))return res.status(400).json({error:'A unique Idempotency-Key is required.'});
  const company=req.user.company_id,tenant=req.user.tenant_id||req.user.home_company_id||company;
  const scoped=requestScopedDb(db,req.user);
  const config=(await scoped.query('SELECT * FROM digest_configs WHERE tenant_id=? AND company_id=?',[tenant,company]))[0];
  if(!config)return res.status(409).json({error:'Save the digest configuration first.'});
  const recipient=JSON.parse(config.recipients_json)[0]||{};
  if(recipient.optedIn!==true)return res.status(400).json({error:'Recipient opt-in is required.'});
  if(channel==='EMAIL'&&(!config.email_enabled||!z.string().email().safeParse(recipient.email).success))return res.status(400).json({error:'Configure an email recipient first.'});
  if(channel==='WHATSAPP'&&(!config.whatsapp_enabled||!/^\+[1-9]\d{7,14}$/.test(recipient.phoneE164||'')))return res.status(400).json({error:'Enable WhatsApp and configure a valid recipient first.'});
  const hash=createHash('sha256').update([tenant,company,'digest-test',supplied].join('|')).digest('hex'),id=randomUUID();
  const fingerprint=createHash('sha256').update(JSON.stringify({channel,configurationVersion:config.row_version})).digest('hex');
  const prev=(await scoped.query('SELECT channel,status,payload_snapshot_json FROM digest_delivery_logs WHERE tenant_id=? AND company_id=? AND idempotency_key=?',[tenant,company,hash]))[0];
  if(prev){if(prev.channel!==channel||JSON.parse(prev.payload_snapshot_json||'{}').fingerprint!==fingerprint)return res.status(409).json({error:'Idempotency key already used for a different request.'});return res.json({status:prev.status,replayed:true});}
  const digest=await digestForScope(scoped,company,config.site_id,null,req.moduleState,config.time_zone),address=channel==='EMAIL'?recipient.email:recipient.phoneE164;
  const masked=channel==='EMAIL'?`${address.slice(0,1)}***@${address.split('@')[1]}`:`***${address.slice(-4)}`;
  try{await scoped.transaction(async q=>{await q('INSERT INTO digest_delivery_logs(id,tenant_id,company_id,site_id,digest_date_local,channel,recipient_masked,provider,idempotency_key,status,payload_snapshot_json) VALUES(?,?,?,?,?,?,?,?,?,?,?)',[id,tenant,company,config.site_id,digest.date,channel,masked,channel==='EMAIL'?'SMTP':config.whatsapp_provider,hash,'CLAIMED',JSON.stringify({fingerprint})]);await audit(q,req.user,'digest.test_requested',id);});}catch(e){const row=(await scoped.query('SELECT channel,status,payload_snapshot_json FROM digest_delivery_logs WHERE tenant_id=? AND company_id=? AND idempotency_key=?',[tenant,company,hash]))[0];if(!row)throw e;if(row.channel!==channel||JSON.parse(row.payload_snapshot_json||'{}').fingerprint!==fingerprint)return res.status(409).json({error:'Idempotency key already used for a different request.'});return res.json({status:row.status,replayed:true});}
  let result;try{if(channel==='EMAIL'){const r=await sendDirectSmtpEmail(scoped,company,{to:address,subject:`Test: ${digest.rendered.subject}`,summary:digest.rendered.text,html:digest.rendered.html,text:digest.rendered.text,eventType:'daily_owner_digest_test'});result={status:r.sent?'SENT':'FAILED'};}else result=await deliverWhatsApp(config,recipient,digest);}catch{result={status:'FAILED'}}
  await scoped.query('UPDATE digest_delivery_logs SET status=?,estimated_unit_cost_inr=?,provider_message_id=?,error_summary=?,sent_at=? WHERE id=? AND tenant_id=? AND company_id=?',[result.status,result.cost??null,result.providerId??null,result.status==='FAILED'?'Delivery failed; check provider configuration.':null,['SENT','MOCK_SENT'].includes(result.status)?new Date().toISOString():null,id,tenant,company]);
  res.json({status:result.status,replayed:false});
 }));
}
