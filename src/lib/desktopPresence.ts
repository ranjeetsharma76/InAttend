// Only launcher-managed local desktop sessions expose this endpoint. A missed
// pagehide leaves the server running; the next launch safely reuses it.
export function startDesktopPresence(){
 if(!globalThis.crypto?.randomUUID)return;
 const id=crypto.randomUUID();let enabled=false;
 const send=(action:'open'|'close',beacon=false)=>{
  const payload=JSON.stringify({id,action});
  if(beacon&&navigator.sendBeacon?.('/api/desktop/lease',new Blob([payload],{type:'application/json'})))return;
  void fetch('/api/desktop/lease',{method:'POST',headers:{'content-type':'application/json'},body:payload,keepalive:beacon}).catch(()=>{});
 };
 const open=()=>{if(enabled)send('open')};
 const visible=()=>{if(!document.hidden)open()};
 const close=()=>{if(enabled)send('close',true)};
 window.addEventListener('pageshow',open);
 window.addEventListener('pagehide',close);
 document.addEventListener('visibilitychange',visible);
 void fetch('/api/desktop/lifecycle',{cache:'no-store'}).then(r=>r.ok?r.json():null).then(data=>{if(data?.enabled){enabled=true;open()}}).catch(()=>{});
}
