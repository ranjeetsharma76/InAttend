import test from 'node:test';
import assert from 'node:assert/strict';
import {encryptSecret} from '../server/crypto-vault.js';
import {deliverWhatsApp} from '../server/modules/digest/whatsappDelivery.js';

test('WhatsApp delivery uses fixed providers and transmits approved templates without exposing credentials in results',async()=>{
 process.env.INATTEND_SECRET_KEY='test-key-for-batch-five-only';
 const recipient={name:'Owner',phoneE164:'+919876543210',optedIn:true};
 const digest={site:'Site',date:'2026-12-17',metrics:{Present:4}};
 const config={whatsapp_provider:'META_CLOUD_API',whatsapp_phone_number_id:'123456789',whatsapp_template_name:'daily_summary',whatsapp_secret_ciphertext:encryptSecret('private-token')};
 let calls=0;
 const post=async(url,body,headers)=>{calls++;assert.equal(url.hostname,'graph.facebook.com');assert.equal(body.type,'template');assert.equal(headers.authorization,'Bearer private-token');return {messages:[{id:'message-1'}]}};
 const sent=await deliverWhatsApp(config,recipient,digest,{post});assert.equal(sent.status,'SENT');assert.equal(sent.providerId,'message-1');assert.ok(!JSON.stringify(sent).includes('private-token'));assert.equal(calls,1);
 config.whatsapp_provider='AISENSY_BSP';
 const other=await deliverWhatsApp(config,recipient,digest,{post:async(url,body)=>{assert.equal(url.hostname,'backend.aisensy.com');assert.equal(body.apiKey,'private-token');assert.equal(body.userName,'Owner');return {}}});assert.equal(other.status,'SENT');
 const skipped=await deliverWhatsApp(config,{...recipient,optedIn:false},digest,{post});assert.equal(skipped.status,'SKIPPED');assert.equal(calls,1);
});
