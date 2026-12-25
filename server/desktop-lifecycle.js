import express from 'express';

// A desktop-started, loopback-only server retires after every registered app
// tab explicitly leaves. A missed browser-close event deliberately leaves the
// server running, so a suspended or crashed browser cannot stop it by accident.
export function registerDesktopLifecycle(app,{enabled=false,onIdle,graceMs=30000,maxTabs=128}={}){
 if(!enabled)return {close(){}};
 const tabs=new Set();let timer=null,observed=false,overflowed=false,inFlight=0;
 const cancel=()=>{if(timer){clearTimeout(timer);timer=null}};
 const arm=()=>{
  cancel();if(!observed||tabs.size||overflowed)return;
  timer=setTimeout(()=>{timer=null;if(tabs.size||overflowed)return;if(inFlight){arm();return}onIdle()},graceMs);
  timer.unref?.();
 };
 const local=req=>['127.0.0.1','::1','::ffff:127.0.0.1'].includes(String(req.socket.remoteAddress||''));
 const safeHost=req=>/^(?:127\.0\.0\.1|localhost):\d{1,5}$/i.test(String(req.get('host')||''));
 const sameOrigin=req=>local(req)&&safeHost(req)&&String(req.get('origin')||'').toLowerCase()===`http://${String(req.get('host')||'').toLowerCase()}`;
 app.get('/api/desktop/lifecycle',(req,res)=>{
  if(!local(req)||!safeHost(req))return res.status(404).end();
  res.set('Cache-Control','no-store').json({enabled:true});
 });
 app.post('/api/desktop/lease',express.json({limit:'1kb'}),(req,res)=>{
  if(!sameOrigin(req))return res.status(403).end();
  const {id,action}=req.body||{};
  if(typeof id!=='string'||!/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(id)||!['open','close'].includes(action))return res.status(400).end();
  if(action==='open'){
   cancel();observed=true;
   if(!tabs.has(id)&&tabs.size>=maxTabs){overflowed=true;return res.status(503).end()}
   tabs.add(id);
  }else if(tabs.delete(id))arm();
  res.status(204).end();
 });
 app.use((req,res,next)=>{
  if(req.path.startsWith('/api/desktop/'))return next();
  inFlight++;let done=false;
  const finish=()=>{if(done)return;done=true;inFlight=Math.max(0,inFlight-1);if(!inFlight&&!tabs.size)arm()};
  res.once('finish',finish);res.once('close',finish);next();
 });
 return {close:cancel};
}

export function desktopLifecycleEnabled({production,host,port,env=process.env}){
 return production&&host==='127.0.0.1'&&port===3000&&env.INATTEND_DESKTOP_AUTOSTOP==='1'&&env.INATTEND_SERVICE_HOST!=='1'&&!env.INATTEND_TLS_DIRECTORY;
}
