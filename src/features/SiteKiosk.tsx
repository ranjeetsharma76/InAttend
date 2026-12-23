import {Building2,Camera,Clock3,Delete,KeyRound,LogIn,LogOut,MapPin,QrCode,RefreshCw,ShieldCheck,Users,WifiOff} from 'lucide-react';
import {useCallback,useEffect,useRef,useState} from 'react';
import {api} from '../api';
import {SelfieCaptureModal} from '../components/SelfieCaptureModal';
import {haversineMeters,SiteGeofenceCard,type GeoCoords} from '../components/SiteGeofenceCard';
import {notifyToast} from '../components/Toast';
import {DataGrid,Dialog,ErrorState,Kpis,Loading,PageHeader,Panel,Pill,useData} from '../components/ui';
import {PortalChevronMark} from '../components/brand/PortalChevronMark';
import {useApp} from '../lib/context';
import {go} from '../lib/router';
import {dateTime} from '../lib/time';
import {geolocationErrorMessage} from '../lib/geolocation';
import {readOfflinePunchQueue,writeOfflinePunchQueue} from '../lib/offlineQueueStorage';
import {syncQueueBatches} from '../lib/offlineQueueSync';
import {assignLegacyKioskQueue,kioskQueueKey,LEGACY_KIOSK_QUEUE_KEY} from '../lib/kioskQueue';

type KioskSite={id:string;code:string;name:string;time_zone:string;latitude:number|null;longitude:number|null;geofence_radius_m:number|null;require_geofence:number;require_selfie?:number};
type KioskPunch={id:string;occurred_at:string;direction:string;source:string;employee_number:string;display_name:string;has_selfie?:number};
type KioskTerminal={id:string;siteId:string;siteName:string;siteCode:string;terminalLabel:string;lastSeenAt:string;status:'Online'|'Offline'};
type KioskOverview={sites:KioskSite[];recent:KioskPunch[];enrolledEmployees:number;terminals?:KioskTerminal[]};
type QueuedKioskPunch={clientId:string;siteId:string;siteName:string;employeeNumber:string;pin:string;direction:'IN'|'OUT';occurredAt:string;selfieData?:string;latitude?:number;longitude?:number;accuracyM?:number};

function loadKioskQueue(key:string):QueuedKioskPunch[]{
  return readOfflinePunchQueue<QueuedKioskPunch>(sessionStorage,key);
}
function saveKioskQueue(key:string,items:QueuedKioskPunch[]){
  try{
    if(!items.length)sessionStorage.removeItem(key);
    else writeOfflinePunchQueue(sessionStorage,key,items);
  }catch(error){
    throw error instanceof Error?error:new Error('Could not update the offline kiosk queue on this device.');
  }
}

export function SiteKioskPage(){
  const app=useApp();
  const kioskKey=kioskQueueKey(app.userId,app.companyId);
  const data=useData(()=>api<KioskOverview>('/kiosk/overview'),[]);
  const [siteId,setSiteId]=useState('');
  const [empCode,setEmpCode]=useState('');
  const [pin,setPin]=useState('');
  const [busy,setBusy]=useState(false);
  const [err,setErr]=useState('');
  const [ok,setOk]=useState<{name:string;code:string;direction:string;time:string;site:string;hasSelfie?:boolean}|null>(null);
  const [selfieData,setSelfieData]=useState<string|null>(null);
  const [selfiePrompt,setSelfiePrompt]=useState<'IN'|'OUT'|'capture'|null>(null);
  const [previewSelfie,setPreviewSelfie]=useState<{employeeName:string;employeeNumber:string;occurredAt:string;selfieData:string}|null>(null);
  const [previewBusy,setPreviewBusy]=useState(false);
  const [now,setNow]=useState(()=>new Date());
  const [online,setOnline]=useState(()=>typeof navigator==='undefined'?true:navigator.onLine);
  const [initialQueue]=useState(()=>{try{return {items:loadKioskQueue(kioskKey),legacy:loadKioskQueue(LEGACY_KIOSK_QUEUE_KEY).length,error:''}}catch(error){return {items:[] as QueuedKioskPunch[],legacy:0,error:(error as Error).message}}});
  const [queue,setQueue]=useState<QueuedKioskPunch[]>(initialQueue.items);
  const [queueError,setQueueError]=useState(initialQueue.error);
  const [legacyCount,setLegacyCount]=useState(initialQueue.legacy);
  const [syncing,setSyncing]=useState(false);
  const syncingRef=useRef(false);
  const mountedRef=useRef(true);
  useEffect(()=>{mountedRef.current=true;return()=>{mountedRef.current=false}},[]);
  const [validateGeofence,setValidateGeofence]=useState(true);
  const [terminalCoords,setTerminalCoords]=useState<GeoCoords|null>(null);
  const [locating,setLocating]=useState(false);
  const [geoError,setGeoError]=useState('');

  const locateTerminal=useCallback(async()=>{
    if(typeof navigator==='undefined'||!navigator.geolocation){
      setGeoError('Browser geolocation is unavailable on this terminal.');
      return null;
    }
    setLocating(true);
    setGeoError('');
    const coords=await new Promise<GeoCoords|null>(resolve=>{
      navigator.geolocation.getCurrentPosition(
        pos=>resolve({latitude:pos.coords.latitude,longitude:pos.coords.longitude,accuracyM:Math.round(pos.coords.accuracy),capturedAt:Date.now()}),
        error=>{setGeoError(geolocationErrorMessage(error));resolve(null)},
        {enableHighAccuracy:true,timeout:15000,maximumAge:60000}
      );
    });
    setLocating(false);
    if(coords)setTerminalCoords(coords);
    return coords;
  },[]);

  async function openSelfie(punchId:string){
    setPreviewBusy(true);
    try{
      const photo=await api<{employeeName:string;employeeNumber:string;occurredAt:string;selfieData:string}>(`/kiosk/punches/${punchId}/selfie`);
      setPreviewSelfie(photo);
    }catch(e){
      setErr((e as Error).message);
    }finally{
      setPreviewBusy(false);
    }
  }

  const [lastHeartbeatAt,setLastHeartbeatAt]=useState<string|null>(null);
  useEffect(()=>{const t=setInterval(()=>setNow(new Date()),1000);return()=>clearInterval(t)},[]);
  useEffect(()=>{if(!siteId&&data.data?.sites?.length)setSiteId(data.data.sites[0].id)},[siteId,data.data]);

  // Send live heartbeat while this Site Kiosk terminal is open so Ops receives offline alerts if it disconnects
  useEffect(()=>{
    if(!siteId)return;
    let alive=true;
    const ping=()=>{
      if(typeof document!=='undefined'&&document.hidden)return;
      api<{lastSeenAt:string}>('/kiosk/heartbeat',{
        method:'POST',
        body:JSON.stringify({siteId,terminalLabel:'Web Site Kiosk'})
      }).then(res=>{if(alive&&res?.lastSeenAt)setLastHeartbeatAt(res.lastSeenAt)}).catch(()=>{});
    };
    ping();
    const timer=setInterval(ping,60000);
    return()=>{alive=false;clearInterval(timer)};
  },[siteId]);

  const activeSite=data.data?.sites.find(s=>s.id===siteId)||data.data?.sites[0];
  const zone=activeSite?.time_zone||'Asia/Kolkata';
  const selfieRequired=Boolean(activeSite&&Number(activeSite.require_selfie)===1);

  const syncQueue=useCallback(async(manual=false)=>{
    let pending:QueuedKioskPunch[];
    try{pending=loadKioskQueue(kioskKey);setQueueError('')}catch(error){setQueueError((error as Error).message);return}
    if(!pending.length||!navigator.onLine||syncingRef.current)return;
    syncingRef.current=true;
    setSyncing(true);
    try{
      const resp=await syncQueueBatches(pending.map(p=>({...p,clientEventId:p.clientId})),batch=>{
        if(!mountedRef.current)throw new Error('Kiosk session changed during sync.');
        return api('/kiosk/punch/sync',{
        method:'POST',
        headers:{'X-Company-Id':app.companyId},
        body:JSON.stringify({
          punches:batch.map(p=>({
            clientEventId:p.clientId,siteId:p.siteId,employeeNumber:p.employeeNumber,
            pin:p.pin,direction:p.direction,occurredAt:p.occurredAt,
            ...(p.latitude!=null&&p.longitude!=null?{latitude:p.latitude,longitude:p.longitude,...(p.accuracyM!=null?{accuracyM:p.accuracyM}:{})}:{}),
            ...(p.selfieData?{selfieData:p.selfieData}:{})
          }))
        })
      })},doneIds=>{
        if(!mountedRef.current)throw new Error('Kiosk session changed during sync.');
        const remaining=loadKioskQueue(kioskKey).filter(p=>!doneIds.has(p.clientId));
        saveKioskQueue(kioskKey,remaining);
        setQueue(remaining);
      });
      if(resp.syncedCount>0){
        notifyToast(`Synced ${resp.syncedCount} offline kiosk punch(es).`,'ok');
        await data.reload();
      }
      if(resp.rejectedCount>0){
        const firstErr=(resp.rejected||[])[0]?.error||'Check employee number or PIN.';
        setErr(`${resp.rejectedCount} queued punch(es) could not sync: ${firstErr}`);
      }else if(manual&&resp.syncedCount===0){
        notifyToast('All queued kiosk punches are up to date.','info');
      }
    }catch(e){
      setErr(`Offline kiosk sync failed: ${(e as Error).message}`);
    }finally{
      syncingRef.current=false;
      setSyncing(false);
    }
  },[data.reload,kioskKey,app.companyId]);

  useEffect(()=>{
    const onOnline=()=>{setOnline(true);void syncQueue(false);};
    const onOffline=()=>setOnline(false);
    window.addEventListener('online',onOnline);
    window.addEventListener('offline',onOffline);
    if(navigator.onLine)void syncQueue(false);
    return()=>{
      window.removeEventListener('online',onOnline);
      window.removeEventListener('offline',onOffline);
    };
  },[syncQueue]);

  function enqueueOffline(direction:'IN'|'OUT',finalSelfie:string|null,coords:GeoCoords|null){
    const item:QueuedKioskPunch={
      clientId:`kiosk-${Date.now()}-${Math.random().toString(36).slice(2,8)}`,
      siteId,
      siteName:activeSite?.name||'Selected site',
      employeeNumber:empCode.trim(),
      pin,
      direction,
      occurredAt:new Date().toISOString(),
      ...(coords?{latitude:coords.latitude,longitude:coords.longitude,...(coords.accuracyM!=null?{accuracyM:coords.accuracyM}:{})}:{}),
      ...(finalSelfie?{selfieData:finalSelfie}:{})
    };
    let next:QueuedKioskPunch[];
    try{next=[...loadKioskQueue(kioskKey),item];saveKioskQueue(kioskKey,next);setQueueError('')}catch(error){
      setErr((error as Error).message||'Could not save the offline kiosk punch on this device.');
      return;
    }
    setQueue(next);
    setOk({name:item.employeeNumber,code:item.employeeNumber,direction,time:item.occurredAt,site:`${item.siteName} (queued offline)`,hasSelfie:Boolean(finalSelfie)});
    setEmpCode('');
    setPin('');
    setSelfieData(null);
    notifyToast(`Saved ${direction} punch offline. Will sync automatically when reconnected.`,'warn');
  }

  async function executeSubmit(direction:'IN'|'OUT',capturedSelfie?:string|null){
    if(!siteId||!empCode.trim()||pin.length<4){
      setErr('Select a site, enter employee code, and enter a 4–6 digit Kiosk PIN.');
      return;
    }
    const finalSelfie=capturedSelfie!==undefined?capturedSelfie:selfieData;
    setErr('');setOk(null);
    let punchCoords:GeoCoords|null=null;
    const enforceGeo=Boolean(activeSite&&((Number(activeSite.require_geofence)===1)||validateGeofence)&&activeSite.latitude!=null&&activeSite.longitude!=null&&Number(activeSite.geofence_radius_m)>0);
    if(enforceGeo&&activeSite){
      const fresh=terminalCoords&&terminalCoords.capturedAt&&(Date.now()-terminalCoords.capturedAt)<60000;
      const coords=fresh?terminalCoords:await locateTerminal();
      if(!coords){
        setErr(`Terminal location access is required while geofence validation is enabled for ${activeSite.name}.`);
        return;
      }
      const dist=haversineMeters(coords.latitude,coords.longitude,Number(activeSite.latitude),Number(activeSite.longitude));
      const rad=Number(activeSite.geofence_radius_m);
      if(dist>rad){
        setErr(`Terminal is ${dist} m from ${activeSite.name} (limit ${rad} m). Move within the site geofence or disable geofence validation.`);
        return;
      }
      punchCoords=coords;
    }
    if(typeof navigator!=='undefined'&&!navigator.onLine){
      enqueueOffline(direction,finalSelfie,punchCoords);
      return;
    }
    setBusy(true);
    try{
      const out=await api<{employeeName:string;employeeNumber:string;direction:string;occurredAt:string;siteName:string;hasSelfie?:boolean}>('/kiosk/punch',{
        method:'POST',
        body:JSON.stringify({siteId,employeeNumber:empCode.trim(),pin,direction,...(punchCoords?{latitude:punchCoords.latitude,longitude:punchCoords.longitude,...(punchCoords.accuracyM!=null?{accuracyM:punchCoords.accuracyM}:{})}:{}),...(finalSelfie?{selfieData:finalSelfie}:{})})
      });
      setOk({name:out.employeeName,code:out.employeeNumber,direction:out.direction,time:out.occurredAt,site:out.siteName,hasSelfie:out.hasSelfie});
      setEmpCode('');
      setPin('');
      setSelfieData(null);
      await data.reload();
    }catch(e){
      const msg=(e as Error).message||'';
      if(!navigator.onLine||/failed to fetch|networkerror|network request failed/i.test(msg)){
        enqueueOffline(direction,finalSelfie,punchCoords);
      }else{
        setErr(msg);
      }
    }finally{setBusy(false)}
  }

  function submit(direction:'IN'|'OUT'){
    if(!siteId||!empCode.trim()||pin.length<4){
      setErr('Select a site, enter employee code, and enter a 4–6 digit Kiosk PIN.');
      return;
    }
    if(selfieRequired&&!selfieData){
      setSelfiePrompt(direction);
      return;
    }
    void executeSubmit(direction);
  }

  function pressDigit(d:string){if(pin.length<6)setPin(p=>p+d)}
  function backspace(){setPin(p=>p.slice(0,-1))}

  const sites=data.data?.sites||[];
  const recent=data.data?.recent||[];
  const terminals=data.data?.terminals||[];
  const onlineTerminals=terminals.filter(t=>t.status==='Online').length;
  const offlineTerminals=terminals.filter(t=>t.status==='Offline').length;
  const geoSites=sites.filter(s=>s.latitude!=null&&s.longitude!=null&&s.geofence_radius_m).length;
  const enforcedSites=sites.filter(s=>Number(s.require_geofence)===1).length;
  const todayIso=new Date().toISOString().slice(0,10);
  const todayKiosk=recent.filter(r=>r.occurred_at.startsWith(todayIso)).length;

  return <>
    <PageHeader
      title={<span className="inline-actions"><PortalChevronMark/>Site Kiosk &amp; Field Check-In</span>}
      tag="Shared terminal"
      sub="Shared tablet/desktop check-in terminal for shop floors, plants, and reception desks using employee code + 4–6 digit PIN."
      actions={app.moduleOn('qr_kiosk')?<button type="button" className="button primary sm" onClick={()=>go(app.workspace==='ops'?'ops':'system','qr-kiosk')}><QrCode size={14}/>Open Rotating QR Kiosk</button>:undefined}
    />

    <Kpis label="Kiosk & geofence overview" items={[
      {label:'Active sites',value:sites.length,tone:'neutral',sub:'Available for kiosk',icon:Building2},
      {label:'PIN-enrolled staff',value:data.data?.enrolledEmployees??'…',tone:'ok',sub:'Set in Account or HR',icon:Users},
      {label:'Kiosk punches today',value:todayKiosk,tone:'accent',sub:`${recent.length} recent logs`,icon:Clock3},
      {label:'Geofenced sites',value:geoSites,tone:'info',sub:`${enforcedSites} strictly enforced`,icon:MapPin},
      {label:'Live terminals',value:terminals.length?`${onlineTerminals}/${terminals.length}`:'Online',tone:offlineTerminals?'warn':'ok',sub:lastHeartbeatAt?`Heartbeat ${dateTime(lastHeartbeatAt)}`:activeSite?activeSite.name:'Select site',icon:ShieldCheck}
    ]}/>

    {data.error?<Panel><ErrorState error={data.error} retry={data.reload}/></Panel>:
    <div className="grid g-2">
      <Panel title="Kiosk check-in terminal" sub="Employees enter their employee number and personal Kiosk PIN (configured under My Account).">
        <div className="panel-body">
          <div style={{display:'flex',justifyContent:'space-between',alignItems:'center',padding:'12px 14px',borderRadius:10,background:'var(--surface-2)',marginBottom:14}}>
            <div>
              <small className="muted" style={{display:'block'}}>Site local time ({zone})</small>
              <strong className="mono" style={{fontSize:26}}>{new Intl.DateTimeFormat('en-IN',{timeZone:zone,hour:'2-digit',minute:'2-digit',second:'2-digit',hour12:true}).format(now)}</strong>
            </div>
            <Pill tone="ok">{activeSite?`${activeSite.code} · ${activeSite.name}`:'No site'}</Pill>
          </div>

          <div className="sub-grid-2">
            <label>Site terminal
              <select value={siteId} onChange={e=>setSiteId(e.target.value)}>
                {sites.map(s=><option key={s.id} value={s.id}>{s.code} · {s.name}</option>)}
              </select>
            </label>
            <label>Employee number
              <input value={empCode} onChange={e=>setEmpCode(e.target.value)} placeholder="e.g. EMP-001" autoComplete="off"/>
            </label>
          </div>

          <label>Kiosk PIN (4–6 digits)
            <input type="password" inputMode="numeric" pattern="[0-9]*" maxLength={6} value={pin} onChange={e=>setPin(e.target.value.replace(/\D/g,''))} placeholder="••••" autoComplete="off"/>
          </label>

          <div style={{display:'grid',gridTemplateColumns:'repeat(3,minmax(0,1fr))',gap:8,margin:'8px 0 14px'}}>
            {['1','2','3','4','5','6','7','8','9','Clear','0','⌫'].map(k=>(
              <button
                key={k}
                type="button"
                className="button"
                style={{justifyContent:'center',height:42,fontSize:15,fontWeight:600}}
                onClick={()=>{if(k==='Clear')setPin('');else if(k==='⌫')backspace();else pressDigit(k)}}
              >
                {k==='⌫'?<Delete size={15}/>:k}
              </button>
            ))}
          </div>

          <div style={{display:'flex',alignItems:'center',justifyContent:'space-between',gap:10,padding:'8px 12px',borderRadius:8,background:'var(--surface-2)',marginBottom:12}}>
            <div style={{display:'flex',alignItems:'center',gap:8}}>
              {selfieData?<img src={selfieData} alt="Captured selfie" style={{width:36,height:28,borderRadius:6,objectFit:'cover',border:'1px solid #cbd5e1'}}/>:<Camera size={16} color="#475569"/>}
              <span style={{fontSize:12,color:'#334155'}}>
                {selfieData?'Selfie ready for verification':selfieRequired?'Selfie photo required for this site':'Optional selfie photo capture'}
              </span>
            </div>
            <div style={{display:'flex',gap:6}}>
              {selfieData&&<button type="button" className="button sm" onClick={()=>setSelfieData(null)}>Clear</button>}
              <button type="button" className="button sm" onClick={()=>setSelfiePrompt('capture')}><Camera size={13}/>{selfieData?'Retake':'Capture Selfie'}</button>
            </div>
          </div>

          {activeSite&&(
            <div style={{marginBottom:12}}>
              <SiteGeofenceCard
                site={activeSite}
                workMode="Site"
                validateGeofence={validateGeofence}
                onToggleValidate={setValidateGeofence}
                userCoords={terminalCoords}
                locating={locating}
                geoError={geoError}
                onLocate={()=>{void locateTerminal()}}
                canEditSite={app.can('org.write')}
                onSiteUpdated={()=>{void data.reload()}}
                compact
              />
            </div>
          )}

          {(!online||queue.length>0)&&<div className="alert warn" role="status" style={{display:'flex',alignItems:'center',justifyContent:'space-between',gap:10,flexWrap:'wrap'}}>
            <span style={{display:'inline-flex',alignItems:'center',gap:8}}>
              <WifiOff size={15}/>
              {!online?'Terminal offline — punches are stored locally and will sync automatically on reconnect.':'Offline kiosk queue ready to sync.'}
              {queue.length>0&&<strong> ({queue.length} queued)</strong>}
            </span>
            {online&&queue.length>0&&<div style={{display:'flex',gap:6}}>
              <button type="button" className="button sm primary" disabled={syncing} onClick={()=>void syncQueue(true)}>
                <RefreshCw size={13}/>{syncing?'Syncing…':'Sync now'}
              </button>
              <button type="button" className="button sm" disabled={syncing} onClick={()=>{if(!window.confirm(`Discard ${queue.length} unsynced kiosk punch${queue.length===1?'':'es'}?`))return;try{saveKioskQueue(kioskKey,[]);setQueue([])}catch(error){setErr((error as Error).message)}}}>Clear</button>
            </div>}
          </div>}

          {legacyCount>0&&<div className="alert warn" role="alert">{legacyCount} older kiosk punch{legacyCount===1?' has':'es have'} no operator or company recorded. Select the correct company before assigning them. <button type="button" className="button sm" onClick={()=>{if(!window.confirm(`Assign these older kiosk punches to ${app.companyName} and your operator account? Only continue if they belong here.`))return;try{setQueue(assignLegacyKioskQueue<QueuedKioskPunch>(sessionStorage,kioskKey));setLegacyCount(0);setQueueError('')}catch(error){setQueueError((error as Error).message)}}}>Assign to {app.companyName}</button></div>}
          {queueError&&<div className="alert error" role="alert">{queueError}</div>}
          {err&&<div className="alert error" role="alert">{err}</div>}
          {ok&&<div className="alert kiosk-success-banner" role="status">
            <svg className="punch-check-svg is-inline" viewBox="0 0 36 36" width="22" height="22" aria-hidden="true">
              <circle className="punch-check-ring" cx="18" cy="18" r="15.5" fill="none" stroke="currentColor" strokeWidth="2.4"/>
              <path className="punch-check-tick" d="M11 18.5l4.8 4.8L25.5 13.5" fill="none" stroke="currentColor" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round"/>
            </svg>
            <span><strong>{ok.name}</strong> ({ok.code}) punched <strong>{ok.direction}</strong> at {ok.site} · {dateTime(ok.time)}{ok.hasSelfie?' · Selfie verified':''}</span>
          </div>}

          <div className="sub-grid-2">
            <button type="button" className="button primary" style={{justifyContent:'center',height:44}} disabled={busy||!sites.length} onClick={()=>submit('IN')}>
              <LogIn size={16}/>{busy?'Recording…':'Punch In'}
            </button>
            <button type="button" className="button danger" style={{justifyContent:'center',height:44}} disabled={busy||!sites.length} onClick={()=>submit('OUT')}>
              <LogOut size={16}/>{busy?'Recording…':'Punch Out'}
            </button>
          </div>
        </div>
      </Panel>

      <Panel title="Recent kiosk punches" sub="Live stream of shared terminal swipes recorded in this company." actions={<Pill tone="info"><KeyRound size={12}/> PIN-verified</Pill>}>
        {data.loading?<Loading/>:
          <DataGrid label="Recent kiosk punches" rows={recent} rowKey={r=>r.id} empty="No kiosk punches recorded yet. Employees can set a 4–6 digit PIN in My Account → Account & Security." columns={[
            {id:'emp',label:'Employee',render:r=><div><strong>{r.display_name}</strong><small className="mono" style={{display:'block'}}>{r.employee_number}</small></div>},
            {id:'dir',label:'Direction',render:r=><div style={{display:'flex',alignItems:'center',gap:6}}><Pill tone={r.direction==='IN'?'ok':'info'}>{r.direction}</Pill>{Number(r.has_selfie)===1&&<button type="button" className="button sm ghost" disabled={previewBusy} onClick={()=>void openSelfie(r.id)} title="View captured verification photo"><Camera size={12}/> Photo</button>}</div>},
            {id:'time',label:'Recorded at',render:r=><span className="mono">{dateTime(r.occurred_at)}</span>}
          ]}/>}
      </Panel>
    </div>}
    <Dialog open={!!previewSelfie} onClose={()=>setPreviewSelfie(null)} title={previewSelfie?`Kiosk Selfie · ${previewSelfie.employeeName}`:'Kiosk Selfie'} sub={previewSelfie?`${previewSelfie.employeeNumber} · ${dateTime(previewSelfie.occurredAt)}`:undefined} footer={<button type="button" className="button primary" onClick={()=>setPreviewSelfie(null)}>Close</button>}>
      {previewSelfie&&<div style={{display:'grid',placeItems:'center',padding:'8px 0'}}>
        <img src={previewSelfie.selfieData} alt={`Verification photo for ${previewSelfie.employeeName}`} style={{maxWidth:'100%',maxHeight:360,borderRadius:10,border:'1px solid var(--line)'}}/>
      </div>}
    </Dialog>
    <SelfieCaptureModal
      open={!!selfiePrompt}
      title={selfiePrompt==='capture'?'Capture Kiosk Verification Selfie':`Kiosk Selfie Verification · Punch ${selfiePrompt}`}
      subtitle={selfieRequired?`${activeSite?.name||'This site'} requires selfie verification for kiosk punches.`:'Attach a live selfie thumbnail to this kiosk punch.'}
      confirmLabel={selfiePrompt==='capture'?'Use Photo':`Confirm & Punch ${selfiePrompt}`}
      onClose={()=>setSelfiePrompt(null)}
      onCapture={dataUrl=>{
        const mode=selfiePrompt;
        setSelfiePrompt(null);
        if(mode==='IN'||mode==='OUT')void executeSubmit(mode,dataUrl);
        else setSelfieData(dataUrl);
      }}
    />
  </>;
}
