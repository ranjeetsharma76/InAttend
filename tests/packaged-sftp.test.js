import test from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync} from 'node:crypto';
import {createRequire} from 'node:module';
import {resolve,join} from 'node:path';
import {pathToFileURL} from 'node:url';

// Set INATTEND_PACKAGE_ROOT to an extracted release after npm ci to test its dependencies.
test('SFTP transport transfers files with packaged dependencies and verifies the host key',async t=>{
 const root=resolve(process.env.INATTEND_PACKAGE_ROOT||'.');
 const require=createRequire(join(root,'package.json'));
 const {Server,utils}=require('ssh2');
 const {STATUS_CODE,OPEN_MODE}=utils.sftp;
 const {createSftpTransport}=await import(pathToFileURL(join(root,'server/modules/integrations/sftpTransport.js')));
 const {computeHostKeyFingerprint}=await import(pathToFileURL(join(root,'server/modules/integrations/ssrfGuard.js')));
 const {encryptSecret}=await import(pathToFileURL(join(root,'server/crypto-vault.js')));
 const {privateKey}=generateKeyPairSync('rsa',{modulusLength:2048,privateKeyEncoding:{type:'pkcs1',format:'pem'},publicKeyEncoding:{type:'spki',format:'pem'}});
 const fingerprint=computeHostKeyFingerprint(utils.parseKey(privateKey).getPublicSSH());
 const files=new Map([['/inbound/input.csv',Buffer.from('employee,code\nDemo,001\n')]]),dirs=new Set(['/','/inbound','/outbound','/archive']);
 const attrs=(path)=>({mode:dirs.has(path)?0o40755:0o100644,size:files.get(path)?.length||0,uid:0,gid:0,atime:1,mtime:1});
 const sockets=new Set();
 const server=new Server({hostKeys:[privateKey]},client=>{
  sockets.add(client);client.on('close',()=>sockets.delete(client));client.on('error',()=>{});
  client.on('authentication',ctx=>ctx.method==='password'&&ctx.username==='fixture'&&ctx.password==='fixture-password'?ctx.accept():ctx.reject());
  client.on('ready',()=>client.on('session',accept=>accept().on('sftp',accept=>{
   const s=accept(),handles=new Map();let next=0;
   const handle=(path,kind)=>{const value=Buffer.alloc(4);value.writeUInt32BE(++next);handles.set(next,{path,kind,read:false});return value};
   const state=h=>h?.length===4?handles.get(h.readUInt32BE()):null;
   s.on('REALPATH',(id,path)=>s.name(id,[{filename:path==='.'?'/':path,longname:path,attrs:{}}]));
   const stat=(id,path)=>dirs.has(path)||files.has(path)?s.attrs(id,attrs(path)):s.status(id,STATUS_CODE.NO_SUCH_FILE);
   s.on('STAT',stat).on('LSTAT',stat);
   s.on('MKDIR',(id,path)=>{dirs.add(path);s.status(id,STATUS_CODE.OK)});
   s.on('OPENDIR',(id,path)=>dirs.has(path)?s.handle(id,handle(path,'dir')):s.status(id,STATUS_CODE.NO_SUCH_FILE));
   s.on('READDIR',(id,h)=>{const st=state(h);if(!st)return s.status(id,STATUS_CODE.FAILURE);if(st.read)return s.status(id,STATUS_CODE.EOF);st.read=true;const prefix=st.path==='/'?'/':st.path+'/';const entries=[...files.keys()].filter(p=>p.startsWith(prefix)&&!p.slice(prefix.length).includes('/')).map(p=>({filename:p.slice(prefix.length),longname:p.slice(prefix.length),attrs:attrs(p)}));return entries.length?s.name(id,entries):s.status(id,STATUS_CODE.EOF)});
   s.on('OPEN',(id,path,flags)=>{if(flags&OPEN_MODE.WRITE)files.set(path,Buffer.alloc(0));if(!files.has(path))return s.status(id,STATUS_CODE.NO_SUCH_FILE);s.handle(id,handle(path,'file'))});
   s.on('READ',(id,h,offset,length)=>{const st=state(h),buf=st&&files.get(st.path);if(!buf)return s.status(id,STATUS_CODE.FAILURE);if(offset>=buf.length)return s.status(id,STATUS_CODE.EOF);s.data(id,buf.subarray(offset,offset+length))});
   s.on('WRITE',(id,h,offset,data)=>{const st=state(h);if(!st)return s.status(id,STATUS_CODE.FAILURE);const old=files.get(st.path)||Buffer.alloc(0),buf=Buffer.alloc(Math.max(old.length,offset+data.length));old.copy(buf);data.copy(buf,offset);files.set(st.path,buf);s.status(id,STATUS_CODE.OK)});
   s.on('CLOSE',(id,h)=>{if(!state(h))return s.status(id,STATUS_CODE.FAILURE);handles.delete(h.readUInt32BE());s.status(id,STATUS_CODE.OK)});
   s.on('RENAME',(id,from,to)=>{if(!files.has(from))return s.status(id,STATUS_CODE.NO_SUCH_FILE);files.set(to,files.get(from));files.delete(from);s.status(id,STATUS_CODE.OK)});
  })));
 });
 await new Promise((resolve,reject)=>server.once('error',reject).listen(0,'127.0.0.1',resolve));
 const oldPrivate=process.env.INATTEND_ALLOW_PRIVATE_SFTP;
 t.after(async()=>{if(oldPrivate===undefined)delete process.env.INATTEND_ALLOW_PRIVATE_SFTP;else process.env.INATTEND_ALLOW_PRIVATE_SFTP=oldPrivate;for(const client of sockets)client.end();await new Promise(resolve=>server.close(resolve))});
 const conn={host:'127.0.0.1',port:server.address().port,username:'fixture',auth_method:'PASSWORD',secret_ciphertext:encryptSecret('fixture-password'),known_host_fingerprint:fingerprint};
 delete process.env.INATTEND_ALLOW_PRIVATE_SFTP;
 await assert.rejects(createSftpTransport(conn).verifyConnection(),error=>error.code==='SSRF_BLOCKED_HOST');
 process.env.INATTEND_ALLOW_PRIVATE_SFTP='1'; // Fixture process only; the production policy remains unchanged.
 const transport=createSftpTransport(conn);
 assert.equal((await transport.verifyConnection()).ok,true);
 await assert.rejects(createSftpTransport({...conn,known_host_fingerprint:'SHA256:incorrect'}).verifyConnection());
 await assert.rejects(createSftpTransport({...conn,secret_ciphertext:encryptSecret('wrong-password')}).verifyConnection());
 assert.deepEqual((await transport.list('/inbound')).map(x=>x.name),['input.csv']);
 assert.equal((await transport.get('/inbound/input.csv')).toString(),'employee,code\nDemo,001\n');
 const result=await transport.putAtomic('/outbound','export.csv',Buffer.from('sample\n'));
 assert.equal(result.bytes,7);assert.equal(files.get('/outbound/export.csv').toString(),'sample\n');assert.ok(files.has('/outbound/export.csv.ready'));assert.ok(!files.has('/outbound/export.csv.tmp'));
 await transport.moveToArchive('/inbound/input.csv','/archive','input.csv');assert.ok(files.has('/archive/input.csv'));assert.ok(!files.has('/inbound/input.csv'));
});
