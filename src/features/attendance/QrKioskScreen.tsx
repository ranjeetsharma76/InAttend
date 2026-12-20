import {Building2,Copy,Maximize2,Minimize2,QrCode,RefreshCw,ShieldCheck,WifiOff} from 'lucide-react';
import QRCode from 'qrcode';
import {useCallback,useEffect,useRef,useState} from 'react';
import {api} from '../../api';
import {ErrorBoundary} from '../../components/ErrorBoundary';
import {notifyToast} from '../../components/Toast';
import {PageHeader,Pill} from '../../components/ui';

type KioskSite={id:string;code:string;name:string;time_zone?:string};
type QrPayload={
  token:string;
  siteId:string;
  siteCode:string;
  siteName:string;
  timeZone:string;
  issuedAt:number;
  expiresAt:number;
  ttlSeconds:number;
};

function QrKioskInner(){
  const [sites,setSites]=useState<KioskSite[]>([]);
  const [siteId,setSiteId]=useState('');
  const [qr,setQr]=useState<QrPayload|null>(null);
  const [qrDataUrl,setQrDataUrl]=useState('');
  const [nowMs,setNowMs]=useState(()=>Date.now());
  const [err,setErr]=useState('');
  const [offline,setOffline]=useState(()=>typeof navigator!=='undefined'&&!navigator.onLine);
  const [busy,setBusy]=useState(false);
  const [fullscreen,setFullscreen]=useState(false);
  const fetchingRef=useRef(false);

  useEffect(()=>{
    let live=true;
    api<{sites:KioskSite[]}>('/kiosk/overview')
      .then(r=>r.sites||[])
      .catch(()=>api<KioskSite[]>('/org/sites'))
      .then(list=>{
        if(!live)return;
        setSites(list||[]);
        if(list?.length)setSiteId(prev=>prev||list[0].id);
      })
      .catch(e=>{if(live)setErr((e as Error).message||'Unable to load sites.');});
    return()=>{live=false};
  },[]);

  const fetchToken=useCallback(async(targetSiteId:string)=>{
    if(!targetSiteId||fetchingRef.current)return;
    fetchingRef.current=true;
    setBusy(true);
    try{
      const data=await api<QrPayload>(`/qr-kiosk/token?siteId=${encodeURIComponent(targetSiteId)}`);
      const url=await QRCode.toDataURL(data.token,{
        width:300,
        margin:2,
        color:{dark:'#0F172A',light:'#FFFFFF'},
      });
      setQr(data);
      setQrDataUrl(url);
      setErr('');
      setOffline(false);
    }catch(e){
      const msg=(e as Error).message||'Failed to refresh QR token.';
      setErr(msg);
      if(e instanceof TypeError||/Failed to fetch|NetworkError/i.test(msg))setOffline(true);
    }finally{
      fetchingRef.current=false;
      setBusy(false);
    }
  },[]);

  useEffect(()=>{
    if(!siteId)return;
    void fetchToken(siteId);
  },[siteId,fetchToken]);

  useEffect(()=>{
    const tick=window.setInterval(()=>setNowMs(Date.now()),500);
    const onOnline=()=>{setOffline(false);if(siteId)void fetchToken(siteId)};
    const onOffline=()=>setOffline(true);
    const onFocus=()=>{if(siteId)void fetchToken(siteId)};
    const onVis=()=>{if(!document.hidden&&siteId)void fetchToken(siteId)};
    window.addEventListener('online',onOnline);
    window.addEventListener('offline',onOffline);
    window.addEventListener('focus',onFocus);
    document.addEventListener('visibilitychange',onVis);
    return()=>{
      window.clearInterval(tick);
      window.removeEventListener('online',onOnline);
      window.removeEventListener('offline',onOffline);
      window.removeEventListener('focus',onFocus);
      document.removeEventListener('visibilitychange',onVis);
    };
  },[siteId,fetchToken]);

  const remainingMs=qr?Math.max(0,qr.expiresAt-nowMs):0;
  const remainingSec=Math.ceil(remainingMs/1000);
  const progressPct=qr?Math.max(0,Math.min(100,(remainingMs/(qr.ttlSeconds*1000))*100)):0;

  useEffect(()=>{
    if(siteId&&qr&&remainingMs<=0&&!fetchingRef.current&&!offline){
      void fetchToken(siteId);
    }
  },[siteId,qr,remainingMs,offline,fetchToken]);

  const tz=qr?.timeZone||'Asia/Kolkata';
  const liveClock=new Intl.DateTimeFormat('en-IN',{
    timeZone:tz,hour:'2-digit',minute:'2-digit',second:'2-digit',hour12:true,
  }).format(nowMs);
  const liveDate=new Intl.DateTimeFormat('en-IN',{
    timeZone:tz,day:'2-digit',month:'short',year:'numeric',weekday:'short',
  }).format(nowMs);

  async function copyToken(){
    if(!qr?.token)return;
    try{
      await navigator.clipboard.writeText(qr.token);
      notifyToast('Current QR token copied for verification.', 'info');
    }catch{/* ignore clipboard errors */}
  }

  return <div style={fullscreen?{position:'fixed',inset:0,zIndex:90,background:'#0F172A',padding:24,overflowY:'auto'}:undefined}>
    {!fullscreen&&(
      <PageHeader
        title="Rotating QR Gate Kiosk"
        tag="45s Rotating Pass"
        sub="Dynamic HMAC-SHA256 QR terminal to prevent screenshot sharing and proxy check-ins at site entry gates."
      />
    )}

    {(offline||err)&&(
      <div className="alert error" role="alert" style={{marginBottom:14}}>
        <WifiOff size={15}/>
        <span>{offline?'Terminal offline — waiting for network connection to rotate gate pass.':err}</span>
      </div>
    )}

    <section
      aria-label="Rotating QR Kiosk Station"
      style={{
        background:'#0F172A',
        color:'#F8FAFC',
        borderRadius:16,
        border:'1px solid rgba(255,255,255,.12)',
        padding:'28px 32px',
        display:'grid',
        gridTemplateColumns:'repeat(auto-fit,minmax(300px,1fr))',
        gap:28,
        alignItems:'center',
        boxShadow:'0 20px 50px rgba(15,23,42,.28)',
      }}
    >
      <div style={{display:'grid',gap:18}}>
        <div style={{display:'flex',alignItems:'center',justifyContent:'space-between',gap:12,flexWrap:'wrap'}}>
          <span style={{display:'inline-flex',alignItems:'center',gap:8,fontSize:12,fontWeight:700,letterSpacing:'.08em',textTransform:'uppercase',color:'#2DD4BF'}}>
            <QrCode size={16}/> Live Gate Pass Terminal
          </span>
          <Pill tone={offline?'bad':'ok'}>{offline?'Offline':'Rotating · 45s TTL'}</Pill>
        </div>

        <div>
          <div className="tabular-nums mono" style={{fontSize:44,fontWeight:700,lineHeight:1.05,color:'#FFFFFF'}}>{liveClock}</div>
          <div className="tabular-nums" style={{fontSize:13,color:'#94A3B8',marginTop:6}}>{liveDate} · {tz}</div>
        </div>

        <label style={{color:'#CBD5E1',fontSize:12}}>
          <span style={{display:'inline-flex',alignItems:'center',gap:6,marginBottom:6}}>
            <Building2 size={13}/> Active Gate Site
          </span>
          <select
            value={siteId}
            onChange={e=>setSiteId(e.target.value)}
            style={{background:'#1E293B',color:'#F8FAFC',border:'1px solid rgba(255,255,255,.18)'}}
          >
            {sites.map(s=><option key={s.id} value={s.id}>{s.code} · {s.name}</option>)}
          </select>
        </label>

        <div>
          <div style={{display:'flex',justifyContent:'space-between',fontSize:12,marginBottom:6,color:'#CBD5E1'}} className="tabular-nums">
            <span>Pass expires in</span>
            <strong style={{color:remainingSec<=10?'#F59E0B':'#2DD4BF'}}>{remainingSec}s</strong>
          </div>
          <div style={{height:8,borderRadius:99,background:'rgba(255,255,255,.1)',overflow:'hidden'}}>
            <div style={{height:'100%',width:`${progressPct}%`,background:remainingSec<=10?'#F59E0B':'#0D9488',transition:'width .4s linear'}}/>
          </div>
        </div>

        <div className="inline-actions">
          <button type="button" className="button primary sm" disabled={busy||!siteId} onClick={()=>void fetchToken(siteId)}>
            <RefreshCw size={13}/>{busy?'Rotating…':'Rotate Now'}
          </button>
          <button type="button" className="button sm" onClick={()=>void copyToken()} style={{background:'#1E293B',color:'#E2E8F0',borderColor:'rgba(255,255,255,.18)'}}>
            <Copy size={13}/>Copy Token
          </button>
          <button type="button" className="button sm" onClick={()=>setFullscreen(v=>!v)} style={{background:'#1E293B',color:'#E2E8F0',borderColor:'rgba(255,255,255,.18)'}}>
            {fullscreen?<><Minimize2 size={13}/>Exit Kiosk</>:<><Maximize2 size={13}/>Fullscreen</>}
          </button>
        </div>

        <div style={{display:'flex',alignItems:'center',gap:8,fontSize:12,color:'#94A3B8'}}>
          <ShieldCheck size={15} color="#0D9488"/>
          <span>Anti-replay single-use nonce + tenant/site assignment enforced server-side.</span>
        </div>
      </div>

      <div style={{display:'grid',placeItems:'center'}}>
        <div style={{background:'#FFFFFF',padding:18,borderRadius:16,boxShadow:'0 12px 32px rgba(0,0,0,.35)',textAlign:'center',maxWidth:336,width:'100%'}}>
          {qrDataUrl?(
            <img src={qrDataUrl} alt="Rotating Gate Kiosk QR Code" style={{width:'100%',maxWidth:280,height:'auto',display:'block',margin:'0 auto'}}/>
          ):(
            <div style={{height:280,display:'grid',placeItems:'center',color:'#475569',fontSize:13}}>Generating gate QR…</div>
          )}
          <div style={{marginTop:10,fontSize:12,fontWeight:700,color:'#0F172A'}}>{qr?`${qr.siteCode} · ${qr.siteName}`:'Select site'}</div>
          <div style={{fontSize:11,color:'#475569'}}>Employees: open My Workspace → QR Gate Check-In</div>
        </div>
      </div>
    </section>
  </div>;
}

export function QrKioskScreen(){
  return <ErrorBoundary>
    <QrKioskInner/>
  </ErrorBoundary>;
}
