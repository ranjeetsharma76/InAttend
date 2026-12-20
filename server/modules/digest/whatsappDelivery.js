import {lookup} from 'node:dns/promises';
import https from 'node:https';
import {isPrivateOrRestrictedHost} from '../integrations/ssrfGuard.js';
import {decryptSecret} from '../../crypto-vault.js';
import {prepareWhatsApp} from './whatsappAdapter.js';

// Hosts are fixed; DNS results are checked and pinned for this connection.
async function postJson(url,body,headers={}){
 const addresses=await lookup(url.hostname,{all:true});
 if(!addresses.length||addresses.some(a=>isPrivateOrRestrictedHost(a.address)))throw new Error('Provider DNS address is not public.');
 const selected=addresses[0];
 return await new Promise((resolve,reject)=>{
  const request=https.request(url,{method:'POST',headers:{'content-type':'application/json',...headers},lookup:(_host,_opts,cb)=>cb(null,selected.address,selected.family),timeout:15000},response=>{
   let data='';response.setEncoding('utf8');response.on('data',chunk=>{data+=chunk;if(data.length>65536)request.destroy()});response.on('end',()=>{if(response.statusCode<200||response.statusCode>=300)return reject(new Error(`Provider returned HTTP ${response.statusCode}.`));try{resolve(JSON.parse(data||'{}'))}catch{reject(new Error('Invalid provider response.'))}});
  });request.on('timeout',()=>request.destroy(new Error('Provider timeout.')));request.on('error',reject);request.end(JSON.stringify(body));
 });
}
export async function deliverWhatsApp(config,recipient,digest,{post=postJson}={}){
 const parameters=[digest.site,digest.date,...Object.values(digest.metrics).map(String)];
 const prepared=prepareWhatsApp({provider:config.whatsapp_provider,recipient,template:config.whatsapp_template_name,parameters});
 if(prepared.skipped)return {status:'SKIPPED'};
 if(config.whatsapp_provider==='MOCK')return {status:'MOCK_SENT',cost:0};
 const secret=decryptSecret(config.whatsapp_secret_ciphertext);if(!secret)throw new Error('Provider credential unavailable.');
 let response;
 if(config.whatsapp_provider==='META_CLOUD_API'){
  if(!/^\d{5,30}$/.test(config.whatsapp_phone_number_id||''))throw new Error('Invalid Meta phone number ID.');
  response=await post(new URL(`https://graph.facebook.com/v23.0/${config.whatsapp_phone_number_id}/messages`),prepared.body,{authorization:`Bearer ${secret}`});
 }else if(config.whatsapp_provider==='AISENSY_BSP'){
  response=await post(new URL('https://backend.aisensy.com/campaign/t1/api/v2'),{...prepared.body,apiKey:secret,userName:recipient.name||'Owner'});
 }else throw new Error('Unsupported provider.');
 return {status:'SENT',cost:prepared.estimatedUnitCostInr,providerId:response.messages?.[0]?.id||response.messageId||null};
}
