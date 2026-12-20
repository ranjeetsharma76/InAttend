import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {mkdtemp,rm} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import {DatabaseSync} from 'node:sqlite';

async function freePort(){const s=net.createServer();await new Promise(r=>s.listen(0,'127.0.0.1',r));const p=s.address().port;await new Promise(r=>s.close(r));return p}
function launch(db,port,key,vault='test-only-persistent-key-32-characters'){
 const env={...process.env,NODE_ENV:'production',DB_PROVIDER:'sqlite',SQLITE_PATH:db,PORT:String(port),HOST:'127.0.0.1',INATTEND_PREVIEW:'1',INATTEND_ALLOW_PREVIEW_LOGINS:'0',INATTEND_SETUP_KEY:key,INATTEND_SECRET_KEY:vault};
 delete env.DATABASE_URL;
 const child=spawn(process.execPath,['server/index.js'],{env,stdio:['ignore','pipe','pipe']});let output='';child.stderr.on('data',x=>output+=x);return {child,getError:()=>output};
}
async function waitReady(proc,port){
 for(let i=0;i<100;i++){if(proc.child.exitCode!==null)throw Error(proc.getError());try{return await (await fetch(`http://127.0.0.1:${port}/api/status`)).json()}catch{}await new Promise(r=>setTimeout(r,100))}
 throw Error('Production server failed to start');
}
test('production startup never seeds preview accounts and requires secure initial setup',async t=>{
 const dir=await mkdtemp(path.join(os.tmpdir(),'inattend-production-'));const db=path.join(dir,'test.db');const port=await freePort();let proc;
 t.after(async()=>{if(proc?.child.exitCode===null){proc.child.kill();await new Promise(r=>proc.child.once('exit',r))}await rm(dir,{recursive:true,force:true})});
 proc=launch(db,port,'','');await new Promise(r=>proc.child.once('exit',r));assert.notEqual(proc.child.exitCode,0);assert.match(proc.getError(),/persistent INATTEND_SECRET_KEY/);
 proc=launch(db,port,'','short');await new Promise(r=>proc.child.once('exit',r));assert.notEqual(proc.child.exitCode,0);assert.match(proc.getError(),/persistent INATTEND_SECRET_KEY/);
 proc=launch(db,port,'');await new Promise(r=>proc.child.once('exit',r));assert.notEqual(proc.child.exitCode,0);assert.match(proc.getError(),/active company-wide System Administrator/);
 proc=launch(db,port,'0123456789abcdef0123456789abcdef');const status=await waitReady(proc,port);assert.equal(status.setupRequired,true);assert.equal(status.previewLoginEnabled,false);assert.equal(status.previewData,false);
 const connection=new DatabaseSync(db,{readOnly:true});try{assert.equal(connection.prepare('SELECT COUNT(*) AS count FROM users').get().count,0)}finally{connection.close()}
 const response=await fetch(`http://127.0.0.1:${port}/api/setup`,{method:'POST',headers:{'content-type':'application/json',origin:'http://localhost:3000'},body:JSON.stringify({setupKey:'0123456789abcdef0123456789abcdef',companyName:'Test Company',username:'first-admin',displayName:'First Admin',password:'StrongPassword#1'})});assert.equal(response.status,201);
 proc.child.kill();await new Promise(r=>proc.child.once('exit',r));
 const edit=new DatabaseSync(db);edit.prepare("UPDATE users SET status='Disabled' WHERE username='first-admin'").run();edit.close();
 proc=launch(db,port,'0123456789abcdef0123456789abcdef');await new Promise(r=>proc.child.once('exit',r));assert.notEqual(proc.child.exitCode,0);assert.match(proc.getError(),/active company-wide System Administrator/);
});
