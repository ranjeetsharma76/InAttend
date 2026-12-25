import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {once} from 'node:events';
import {setTimeout as delay} from 'node:timers/promises';
import express from 'express';
import {desktopLifecycleEnabled,registerDesktopLifecycle} from '../server/desktop-lifecycle.js';

test('desktop shutdown is limited to an explicitly launched loopback app, never a service or LAN host',()=>{
 const base={production:true,host:'127.0.0.1',port:3000,env:{INATTEND_DESKTOP_AUTOSTOP:'1'}};
 assert.equal(desktopLifecycleEnabled(base),true);
 for(const change of [{production:false},{host:'0.0.0.0'},{port:3001},{env:{}},{env:{INATTEND_DESKTOP_AUTOSTOP:'1',INATTEND_SERVICE_HOST:'1'}},{env:{INATTEND_DESKTOP_AUTOSTOP:'1',INATTEND_TLS_DIRECTORY:'configured'}}])assert.equal(desktopLifecycleEnabled({...base,...change}),false);
});

test('only an explicit close of the last local tab triggers shutdown, with reload grace and origin checks',async()=>{
 const app=express();let stops=0;
 const lifecycle=registerDesktopLifecycle(app,{enabled:true,graceMs:60,onIdle:()=>{stops++}});
 const server=app.listen(0,'127.0.0.1');await once(server,'listening');
 const base=`http://127.0.0.1:${server.address().port}`;
 const post=(body,origin=base)=>fetch(base+'/api/desktop/lease',{method:'POST',headers:{'content-type':'application/json',...(origin?{origin}:{})},body:JSON.stringify(body)});
 const a=randomUUID(),b=randomUUID();
 try{
  assert.equal((await (await fetch(base+'/api/desktop/lifecycle')).json()).enabled,true);
  assert.equal((await post({id:a,action:'open'},'http://attacker.invalid')).status,403);
  assert.equal((await post({id:a,action:'open'},'')).status,403);
  assert.equal((await post({id:'bad',action:'open'})).status,400);
  assert.equal((await post({id:a,action:'open'})).status,204);
  assert.equal((await post({id:b,action:'open'})).status,204);
  assert.equal((await post({id:a,action:'close'})).status,204);
  await delay(120);assert.equal(stops,0,'another open tab must prevent shutdown');
  assert.equal((await post({id:b,action:'close'})).status,204);
  await delay(15);assert.equal((await post({id:b,action:'open'})).status,204);
  await delay(120);assert.equal(stops,0,'a reload within the grace period must prevent shutdown');
  assert.equal((await post({id:b,action:'close'})).status,204);
  await delay(120);assert.equal(stops,1);
 }finally{lifecycle.close();await new Promise(resolve=>server.close(resolve))}
});

test('in-flight work postpones shutdown and excess tabs fail safe',async()=>{
 const app=express();let stops=0,finish;
 const lifecycle=registerDesktopLifecycle(app,{enabled:true,graceMs:50,onIdle:()=>{stops++}});
 app.get('/work',(_req,res)=>{finish=()=>res.end('done')});
 const server=app.listen(0,'127.0.0.1');await once(server,'listening');
 const base=`http://127.0.0.1:${server.address().port}`,id=randomUUID();
 const post=action=>fetch(base+'/api/desktop/lease',{method:'POST',headers:{'content-type':'application/json',origin:base},body:JSON.stringify({id,action})});
 try{
  await post('open');const work=fetch(base+'/work');
  while(!finish)await delay(5);
  await post('close');await delay(110);assert.equal(stops,0);
  finish();await work;await delay(110);assert.equal(stops,1);
 }finally{lifecycle.close();await new Promise(resolve=>server.close(resolve))}

 const app2=express();let stops2=0;
 const lifecycle2=registerDesktopLifecycle(app2,{enabled:true,graceMs:30,maxTabs:1,onIdle:()=>{stops2++}});
 const server2=app2.listen(0,'127.0.0.1');await once(server2,'listening');const base2=`http://127.0.0.1:${server2.address().port}`;
 const lease=(id,action)=>fetch(base2+'/api/desktop/lease',{method:'POST',headers:{'content-type':'application/json',origin:base2},body:JSON.stringify({id,action})});
 try{const a=randomUUID();assert.equal((await lease(a,'open')).status,204);assert.equal((await lease(randomUUID(),'open')).status,503);await lease(a,'close');await delay(90);assert.equal(stops2,0)}finally{lifecycle2.close();await new Promise(resolve=>server2.close(resolve))}
});
