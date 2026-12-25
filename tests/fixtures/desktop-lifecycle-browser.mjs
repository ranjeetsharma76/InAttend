import express from 'express';
import {readFileSync} from 'node:fs';
import ts from 'typescript';
import {registerDesktopLifecycle} from '../../server/desktop-lifecycle.js';

const app=express();let server;
app.use((req,res,next)=>{if(req.path==='/api/desktop/lease')res.once('finish',()=>console.log(`LEASE_HTTP_${res.statusCode}`));next()});
const lifecycle=registerDesktopLifecycle(app,{enabled:true,graceMs:1000,onIdle:()=>{console.log('IDLE_SHUTDOWN');server.close();lifecycle.close()}});
app.get('/',(_req,res)=>res.type('html').send('<!doctype html><title>InAttend desktop lifecycle fixture</title><p>Disposable desktop lifecycle test</p><script type="module" src="/fixture.js"></script>'));
app.get('/fixture.js',(_req,res)=>{
 const source=readFileSync(new URL('../../src/lib/desktopPresence.ts',import.meta.url),'utf8');
 res.type('js').send(ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022}}).outputText+'\nstartDesktopPresence();');
});
server=app.listen(45994,'127.0.0.1',()=>console.log('FIXTURE_READY'));
