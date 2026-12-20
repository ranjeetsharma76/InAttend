import test from 'node:test';
import assert from 'node:assert/strict';
import {openDatabase} from '../server/database.js';
import {createApp} from '../server/app.js';
import {deliverWhatsApp} from '../server/modules/digest/whatsappDelivery.js';
import {startDigestScheduler} from '../server/modules/digest/configRoutes.js';

test('preview shortcuts require development or explicit production opt-in',async t=>{
 const oldEnv=process.env.NODE_ENV,oldOpt=process.env.INATTEND_ALLOW_PREVIEW_LOGINS;
 const db=await openDatabase({provider:'sqlite',sqlitePath:':memory:'});
 const server=createApp(db,{previewData:true}).listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));
 t.after(async()=>{if(oldEnv===undefined)delete process.env.NODE_ENV;else process.env.NODE_ENV=oldEnv;if(oldOpt===undefined)delete process.env.INATTEND_ALLOW_PREVIEW_LOGINS;else process.env.INATTEND_ALLOW_PREVIEW_LOGINS=oldOpt;await new Promise(r=>server.close(r));await db.close()});
 const status=async()=>await (await fetch(`http://127.0.0.1:${server.address().port}/api/status`)).json();
 process.env.NODE_ENV='production';delete process.env.INATTEND_ALLOW_PREVIEW_LOGINS;assert.equal((await status()).previewLoginEnabled,false);
 process.env.INATTEND_ALLOW_PREVIEW_LOGINS='1';assert.equal((await status()).previewLoginEnabled,true);
 delete process.env.INATTEND_ALLOW_PREVIEW_LOGINS;process.env.NODE_ENV='development';assert.equal((await status()).previewLoginEnabled,true);
});

test('mock WhatsApp and scheduler startup do not perform network delivery',async()=>{
 let requests=0,queries=0;
 const result=await deliverWhatsApp({whatsapp_provider:'MOCK',whatsapp_template_name:'daily_summary'},{phoneE164:'+919876543210',optedIn:true},{site:'Site',date:'2026-12-17',metrics:{}},{post:async()=>{requests++;throw Error('unexpected network')}});
 assert.equal(result.status,'MOCK_SENT');assert.equal(requests,0);
 const stop=startDigestScheduler({query:async()=>{queries++;throw Error('unexpected startup query')}});stop();assert.equal(queries,0);
});
