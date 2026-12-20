import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {PassThrough} from 'node:stream';
import {runLocalP0Sqlcmd} from '../scripts/lib/mssql-p0-sqlcmd.mjs';

function fake({exit=0,output='ok',errorText=''}={}){
 let args,input='';
 const spawnProcess=(...values)=>{
  args=values;const child=new EventEmitter();child.stdout=new PassThrough();child.stderr=new PassThrough();child.stdin=new PassThrough();child.kill=()=>{};
  child.stdin.on('data',chunk=>{input+=chunk});child.stdin.on('finish',()=>{child.stdout.write(output);child.stderr.write(errorText);child.emit('close',exit)});return child;
 };
 return {spawnProcess,observed:()=>({args,input})};
}
test('SQL transport sends batches through stdin to local Windows integrated authentication',async()=>{
 const f=fake();assert.equal(await runLocalP0Sqlcmd('SELECT 1',{spawnProcess:f.spawnProcess}),'ok');
 const {args,input}=f.observed();assert.equal(args[0],'sqlcmd');assert.deepEqual(args[1].slice(0,6),['-S','lpc:(local)','-E','-d','master','-b']);
 assert.equal(args[2].shell,false);assert.equal(input,'SELECT 1\nGO\n');
});
test('SQL transport suppresses error output and bounds result size',async()=>{
 const failure=fake({exit:1,errorText:'sensitive SQL literal'});
 await assert.rejects(runLocalP0Sqlcmd('SELECT 1',{spawnProcess:failure.spawnProcess}),error=>!error.message.includes('sensitive'));
 const large=fake({output:'0123456789'});await assert.rejects(runLocalP0Sqlcmd('SELECT 1',{spawnProcess:large.spawnProcess,maxOutputBytes:5}),/exceeded/);
});
