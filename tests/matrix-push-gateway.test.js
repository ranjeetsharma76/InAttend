import test from 'node:test';
import assert from 'node:assert/strict';
import {GatewayQueue} from '../server/domain/gateway-queue.js';
import {createMatrixPushGateway} from '../server/matrix-push-gateway.js';
import {spawnSync} from 'node:child_process';
import {existsSync,mkdtempSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import https from 'node:https';
import {openDatabase} from '../server/database.js';
import {createApp} from '../server/app.js';

test('Matrix PUSH loopback gateway authenticates, handles login/poll, and durably queues events before acknowledgement',async t=>{
 const queue=new GatewayQueue(':memory:'),config={offset:'+05:30',entryCode:'0',exitCode:'1',sequenceEpoch:'cycle1'};
 let polls=0;const server=createMatrixPushGateway({queue,serial:'ABC123456789',deviceType:'0',username:'device',password:'device-secret',config,onPoll:()=>polls++}).listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));t.after(async()=>{await new Promise(r=>server.close(r));queue.close()});
 const base=`http://127.0.0.1:${server.address().port}`,auth={authorization:`Basic ${Buffer.from('device:device-secret').toString('base64')}`},identity='device-type=0&serial-no=ABC123456789';
 assert.equal((await fetch(`${base}/login?${identity}`)).status,401);
 assert.equal((await fetch(`${base}/login?device-type=0&serial-no=OTHER`,{headers:auth})).status,403);
 let r=await fetch(`${base}/login?${identity}`,{headers:auth});assert.equal(await r.text(),'poll-interval=15 poll-duration=10 poll-count=3 status=1 format=0');
 r=await fetch(`${base}/poll?${identity}`,{headers:auth});assert.match(await r.text(),/cmd-avlbl=0/);assert.equal(polls,1);
 const event=`${identity}&seq-no=42&evt_id=101&field-1=777&field-3=0&date-yyyy=2026&date-mm=12&date-dd=12&time-hh=09&time-mm=15&time-ss=00`;
 r=await fetch(`${base}/setevent?${event}`,{headers:auth});assert.equal(await r.text(),'status=1');assert.equal(queue.list().length,1);
 assert.equal((await fetch(`${base}/setevent?${event}`,{headers:auth})).status,200);assert.equal(queue.list().length,1);
 assert.equal((await fetch(`${base}/setevent?${event}&field-3=1`,{headers:auth})).status,400);
 assert.equal((await fetch(`${base}/setevent?${event.replace('evt_id=101','evt_id=151')}`,{headers:auth})).status,400);
 const denied=event.replace('evt_id=101','evt_id=151').replace('seq-no=42','seq-no=43');
 assert.equal((await fetch(`${base}/setevent?${denied}`,{headers:auth})).status,200);assert.equal(queue.listQuarantine().length,1);
 assert.equal((await fetch(`${base}/setevent?${denied}`,{headers:auth})).status,200);assert.equal(queue.listQuarantine().length,1);
 assert.equal((await fetch(`${base}/setevent?${denied.replace('151','201')}`,{headers:auth})).status,400);
 const rollover=event.replace('evt_id=101','evt_id=452').replace('seq-no=42','seq-no=44');assert.equal((await fetch(`${base}/setevent?${rollover}`,{headers:auth})).status,409);assert.equal(queue.listQuarantine().length,2);
 const rolloverId=queue.listQuarantine().find(x=>x.event_id==='452').external_id;
 assert.throws(()=>queue.acknowledgeRollover(rolloverId,'cycle1','Checked'),/differ/);
 assert.equal(queue.acknowledgeRollover(rolloverId,'cycle2','Verified rollover').duplicate,false);assert.equal(queue.acknowledgeRollover(rolloverId,'cycle2','Verified rollover').duplicate,true);
 assert.equal((await fetch(`${base}/setevent?${rollover}`,{headers:auth})).status,409);
 config.sequenceEpoch='cycle2';assert.equal((await fetch(`${base}/setevent?${rollover}`,{headers:auth})).status,200);
});

test('Matrix gateway refuses a non-loopback listener without TLS',()=>{
 const child=spawnSync(process.execPath,['server/matrix-push-cli.js'],{encoding:'utf8',env:{...process.env,INATTEND_GATEWAY_DB:':memory:',MATRIX_BIND:'0.0.0.0',MATRIX_TLS_CERT:'',MATRIX_TLS_KEY:''}});
 assert.notEqual(child.status,0);assert.match(child.stderr,/requires TLS/);
});

test('Matrix gateway serves its authenticated protocol over TLS',async t=>{
 const openssl=process.platform==='win32'?'C:\\Program Files\\Git\\usr\\bin\\openssl.exe':'openssl';
 if(process.platform==='win32'&&!existsSync(openssl))return t.skip('OpenSSL unavailable');
 const dir=mkdtempSync(join(tmpdir(),'inattend-tls-')),key=join(dir,'key.pem'),cert=join(dir,'cert.pem');
 const result=spawnSync(openssl,['req','-x509','-newkey','rsa:2048','-nodes','-keyout',key,'-out',cert,'-subj','/CN=localhost','-days','1'],{encoding:'utf8'});if(result.status!==0){rmSync(dir,{recursive:true,force:true});return t.skip('OpenSSL unavailable')}
 const queue=new GatewayQueue(':memory:'),server=createMatrixPushGateway({queue,serial:'ABC123456789',deviceType:'0',username:'device',password:'device-secret',config:{offset:'+05:30',entryCode:'0',exitCode:'1',sequenceEpoch:'cycle1'},tls:{key:readFileSync(key),cert:readFileSync(cert)}}).listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));t.after(async()=>{await new Promise(r=>server.close(r));queue.close();rmSync(dir,{recursive:true,force:true})});
 const response=await new Promise((resolve,reject)=>{https.get({hostname:'127.0.0.1',port:server.address().port,path:'/poll?device-type=0&serial-no=ABC123456789',rejectUnauthorized:false,headers:{authorization:`Basic ${Buffer.from('device:device-secret').toString('base64')}`}},r=>{let body='';r.on('data',x=>body+=x);r.on('end',()=>resolve({status:r.statusCode,body}))}).on('error',reject)});
 assert.equal(response.status,200);assert.match(response.body,/status=1/);
});

test('Matrix request flows through durable outbox into the authenticated attendance ledger',async t=>{
 const db=await openDatabase({provider:'sqlite',sqlitePath:':memory:'}),app=createApp(db,{setupKey:'Test-only-setup-key-123456789012345'}).listen(0,'127.0.0.1');await new Promise(r=>app.once('listening',r));
 const queue=new GatewayQueue(':memory:'),gateway=createMatrixPushGateway({queue,serial:'ABC123456789',deviceType:'0',username:'device',password:'secret',config:{offset:'+05:30',entryCode:'0',exitCode:'1',sequenceEpoch:'cycle1'}}).listen(0,'127.0.0.1');await new Promise(r=>gateway.once('listening',r));t.after(async()=>{await new Promise(r=>gateway.close(r));queue.close();await new Promise(r=>app.close(r));await db.close()});
 const base=`http://127.0.0.1:${app.address().port}`,password='Testing-Password-2026!',req=(path,method='GET',body,cookie)=>fetch(base+path,{method,headers:{origin:'http://localhost:5173',...(body?{'content-type':'application/json'}:{}),...(cookie?{cookie}:{})},...(body?{body:JSON.stringify(body)}:{})});
 await req('/api/setup','POST',{setupKey:'Test-only-setup-key-123456789012345',companyName:'Test',username:'admin',displayName:'Admin',password});const admin=(await req('/api/login','POST',{username:'admin',password})).headers.get('set-cookie').split(';')[0];
 const employee=(await (await req('/api/employees','POST',{employeeNumber:'E1',displayName:'Employee',email:'e@example.test'},admin)).json()).id,device=(await (await req('/api/devices','POST',{code:'M1',name:'Matrix',vendor:'Matrix'},admin)).json()).id;
 const token=(await (await req(`/api/devices/${device}/credential`,'POST',undefined,admin)).json()).token;await req(`/api/devices/${device}/mappings`,'PUT',{deviceEmployeeCode:'777',employeeId:employee},admin);
 const params='device-type=0&serial-no=ABC123456789&seq-no=42&evt_id=101&field-1=777&field-3=0&date-yyyy=2025&date-mm=01&date-dd=01&time-hh=09&time-mm=15&time-ss=00';
 const incoming=await fetch(`http://127.0.0.1:${gateway.address().port}/setevent?${params}`,{headers:{authorization:`Basic ${Buffer.from('device:secret').toString('base64')}`}});assert.equal(await incoming.text(),'status=1');
 assert.equal((await queue.flush({baseUrl:base,token})).accepted,1);const punches=await (await req('/api/punches','GET',undefined,admin)).json();assert.equal(punches.length,1);assert.equal(punches[0].occurred_at,'2025-01-01T03:45:00.000Z');assert.equal(punches[0].direction,'IN');
});
