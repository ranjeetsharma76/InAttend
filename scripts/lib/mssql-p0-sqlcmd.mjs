// Local Windows-integrated SQL Server transport. The calling guard must verify
// server/database identity in each batch; this module does not authorize DDL.
import {spawn} from 'node:child_process';

export function runLocalP0Sqlcmd(batch,{spawnProcess=spawn,timeoutMs=30000,maxOutputBytes=1048576}={}){
 if(typeof batch!=='string'||!batch.trim()||batch.length>262144)throw new Error('Invalid fixture SQL batch.');
 if(!Number.isSafeInteger(timeoutMs)||timeoutMs<100||timeoutMs>120000||!Number.isSafeInteger(maxOutputBytes)||maxOutputBytes<1||maxOutputBytes>1048576)throw new Error('Invalid SQL transport limits.');
 return new Promise((resolve,reject)=>{
  let child,done=false,size=0,stdout='',timer;
  const finish=(error,value)=>{if(done)return;done=true;clearTimeout(timer);if(error)reject(error);else resolve(value)};
  try{child=spawnProcess('sqlcmd',['-S','lpc:(local)','-E','-d','master','-b','-l','5','-y','0','-w','65535'],{windowsHide:true,shell:false,stdio:['pipe','pipe','pipe']})}catch{finish(new Error('Local SQL Server transport could not start.'));return}
  timer=setTimeout(()=>{child.kill();finish(new Error('Local SQL Server transport timed out.'))},timeoutMs);timer.unref?.();
  child.stdout.on('data',chunk=>{size+=chunk.length;if(size>maxOutputBytes){child.kill();finish(new Error('Local SQL Server output exceeded its limit.'))}else stdout+=chunk.toString('utf8')});
  // Never forward SQL Server error text: it can contain SQL literals or secrets.
  child.stderr.on('data',()=>{});
  child.on('error',()=>finish(new Error('Local SQL Server transport failed.')));
  child.on('close',code=>code===0?finish(null,stdout):finish(new Error(`Local SQL Server batch failed (${stdout.match(/\bMsg\s+\d+\b/)?.[0] || 'error unavailable'}); details suppressed.`)));
  child.stdin.on('error',()=>finish(new Error('Local SQL Server transport failed.')));
  child.stdin.end(`${batch}\nGO\n`);
 });
}
