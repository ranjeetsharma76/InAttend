import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,rm,readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import vm from 'node:vm';
import express from 'express';
import {serveProductionAssets} from '../server/static-assets.js';

test('missing hashed assets return a non-cacheable 404 instead of the app shell',async t=>{
 const root=await mkdtemp(join(tmpdir(),'inattend-assets-'));
 await mkdir(join(root,'assets'));
 await writeFile(join(root,'index.html'),'<html>application shell</html>');
 await writeFile(join(root,'assets','entry-123.js'),'export const ready=true;');
 const app=express();serveProductionAssets(app,root);
 const server=app.listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));
 t.after(async()=>{await new Promise(resolve=>server.close(resolve));await rm(root,{recursive:true,force:true})});
 const base=`http://127.0.0.1:${server.address().port}`;
 const missing=await fetch(base+'/assets/old-entry.js');
 assert.equal(missing.status,404);assert.match(missing.headers.get('cache-control'),/no-store/);
 assert.doesNotMatch(await missing.text(),/application shell/);
 const asset=await fetch(base+'/assets/entry-123.js');assert.equal(asset.status,200);assert.match(asset.headers.get('cache-control'),/immutable/);
 const route=await fetch(base+'/my/attendance');assert.equal(route.status,200);assert.match(await route.text(),/application shell/);
});

test('service worker does not cache HTML as a bundle or delete other applications caches',async()=>{
 const handlers={},stored=new Map(),deleted=[];
 const cache={match:async request=>stored.get(request.url),put:async(request,response)=>stored.set(request.url,response),addAll:async()=>{}};
 const caches={open:async()=>cache,keys:async()=>['inattend-shell-v6','inattend-shell-v7','other-app'],delete:async key=>{deleted.push(key)}};
 let nextResponse;
 const self={location:{origin:'https://demo.test'},clients:{claim:async()=>{}},skipWaiting:async()=>{},addEventListener:(name,fn)=>{handlers[name]=fn}};
 vm.runInNewContext(await readFile(new URL('../public/sw.js',import.meta.url),'utf8'),{self,caches,fetch:async()=>nextResponse,URL,Promise});
 let activation;handlers.activate({waitUntil:p=>{activation=p}});await activation;
 assert.deepEqual(deleted,['inattend-shell-v6']);
 const request={method:'GET',mode:'cors',url:'https://demo.test/assets/missing.js'};
 const response=type=>({ok:true,redirected:false,type:'basic',headers:{get:()=>type},clone(){return this}});
 let result;
 nextResponse=response('text/html; charset=utf-8');handlers.fetch({request,respondWith:p=>{result=p}});await result;
 assert.equal(stored.size,0);
 nextResponse=response('text/javascript');handlers.fetch({request,respondWith:p=>{result=p}});await result;
 assert.equal(stored.size,1);
});
