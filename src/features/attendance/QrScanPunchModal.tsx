import {Camera,LogIn,LogOut,QrCode} from 'lucide-react';
import {useEffect,useRef,useState} from 'react';
import {api} from '../../api';
import {notifyToast} from '../../components/Toast';
import {Dialog} from '../../components/ui';
import {getClientDeviceId,newIdempotencyKey} from './deviceId';

type BarcodeDetectorInstance={detect:(src:HTMLVideoElement)=>Promise<Array<{rawValue?:string}>>};
type BarcodeDetectorCtor=new(opts?:{formats?:string[]})=>BarcodeDetectorInstance;

export function QrScanPunchModal({
  open,
  onClose,
  onPunched,
}:{
  open:boolean;
  onClose:()=>void;
  onPunched:()=>Promise<void>|void;
}){
  const [token,setToken]=useState('');
  const [direction,setDirection]=useState<'IN'|'OUT'>('IN');
  const [cameraActive,setCameraActive]=useState(false);
  const [cameraErr,setCameraErr]=useState('');
  const [busy,setBusy]=useState(false);
  const [err,setErr]=useState('');
  const videoRef=useRef<HTMLVideoElement>(null);
  const streamRef=useRef<MediaStream|null>(null);

  const supportsLiveQr=typeof window!=='undefined'&&'BarcodeDetector' in window&&Boolean(navigator.mediaDevices?.getUserMedia);

  useEffect(()=>{
    if(!open||!cameraActive){
      streamRef.current?.getTracks().forEach(t=>t.stop());
      streamRef.current=null;
      return;
    }
    let alive=true;
    let rafId=0;
    const Detector=(window as unknown as {BarcodeDetector?:BarcodeDetectorCtor}).BarcodeDetector;
    if(!Detector){
      setCameraErr('Live QR camera detection is not supported in this browser; paste the kiosk token below.');
      setCameraActive(false);
      return;
    }
    const detector=new Detector({formats:['qr_code']});
    navigator.mediaDevices.getUserMedia({video:{facingMode:'environment'}})
      .then(async stream=>{
        if(!alive){stream.getTracks().forEach(t=>t.stop());return;}
        streamRef.current=stream;
        if(videoRef.current){
          videoRef.current.srcObject=stream;
          await videoRef.current.play().catch(()=>{});
        }
        const scanTick=async()=>{
          if(!alive)return;
          try{
            if(videoRef.current&&videoRef.current.readyState>=2){
              const codes=await detector.detect(videoRef.current);
              const raw=codes.find(c=>c.rawValue)?.rawValue?.trim();
              if(raw){
                setToken(raw);
                setCameraActive(false);
                notifyToast('QR code captured from camera.','ok');
                return;
              }
            }
          }catch{/* ignore frame decode errors */}
          rafId=window.setTimeout(()=>{void scanTick()},250);
        };
        void scanTick();
      })
      .catch(()=>{
        if(alive){
          setCameraErr('Camera access denied or unavailable.');
          setCameraActive(false);
        }
      });

    return()=>{
      alive=false;
      if(rafId)window.clearTimeout(rafId);
      streamRef.current?.getTracks().forEach(t=>t.stop());
      streamRef.current=null;
    };
  },[open,cameraActive]);

  useEffect(()=>{
    if(!open){
      setCameraActive(false);
      setErr('');
      setCameraErr('');
    }
  },[open]);

  async function submit(){
    if(!token.trim()||busy)return;
    setBusy(true);setErr('');
    try{
      let coords:{latitude:number;longitude:number;accuracyM:number}|null=null;
      if(typeof navigator!=='undefined'&&navigator.geolocation){
        coords=await new Promise(res=>{
          navigator.geolocation.getCurrentPosition(
            p=>res({latitude:p.coords.latitude,longitude:p.coords.longitude,accuracyM:Math.round(p.coords.accuracy)}),
            ()=>res(null),
            {enableHighAccuracy:true,timeout:2500,maximumAge:60000}
          );
        });
      }
      const out=await api<{reviewStatus?:string;reviewFlags?:string[]}>('/qr-kiosk/scan',{
        method:'POST',
        headers:{'Idempotency-Key':newIdempotencyKey('qr-scan')},
        body:JSON.stringify({
          token:token.trim(),
          direction,
          workMode:'Site',
          deviceId:getClientDeviceId(),
          ...(coords||{}),
        }),
      });
      const flagged=out.reviewStatus==='REVIEW_PENDING';
      notifyToast(
        flagged?`QR punch recorded (${direction}) · flagged for supervisor verification.`:`QR Gate ${direction} punch recorded.`,
        flagged?'warn':'ok'
      );
      setToken('');
      await onPunched();
      onClose();
    }catch(e){
      setErr((e as Error).message);
    }finally{
      setBusy(false);
    }
  }

  return <Dialog
    open={open}
    onClose={onClose}
    title="QR Gate Kiosk Check-In"
    sub="Scan or enter the 45-second rotating token displayed on your site gate kiosk."
    footer={<>
      <button type="button" className="button" onClick={onClose}>Cancel</button>
      <button type="button" className="button primary" disabled={busy||token.trim().length<10} onClick={()=>void submit()}>
        {direction==='IN'?<LogIn size={14}/>:<LogOut size={14}/>}
        {busy?'Verifying QR…':`Punch ${direction} via QR`}
      </button>
    </>}
  >
    <div style={{display:'grid',gap:12}}>
      <div className="seg-filter" role="group" aria-label="QR punch direction" style={{width:'fit-content'}}>
        <button type="button" className={direction==='IN'?'active':''} onClick={()=>setDirection('IN')}>Punch In</button>
        <button type="button" className={direction==='OUT'?'active':''} onClick={()=>setDirection('OUT')}>Punch Out</button>
      </div>

      {supportsLiveQr&&(
        <div style={{display:'flex',alignItems:'center',justifyContent:'space-between',gap:8}}>
          <button type="button" className="button sm" onClick={()=>{setCameraErr('');setCameraActive(v=>!v)}}>
            <Camera size={13}/>{cameraActive?'Stop camera scan':'Scan QR with camera'}
          </button>
          <span className="muted" style={{fontSize:11}}>Device: <span className="mono">{getClientDeviceId().slice(0,14)}…</span></span>
        </div>
      )}

      {cameraActive&&(
        <div style={{borderRadius:10,overflow:'hidden',border:'2px solid #0D9488',background:'#0F172A'}}>
          <video ref={videoRef} playsInline muted style={{width:'100%',maxHeight:220,display:'block',objectFit:'cover'}}/>
        </div>
      )}
      {cameraErr&&<div className="alert warn" style={{margin:0}}>{cameraErr}</div>}

      <label>Rotating QR Token
        <textarea
          rows={3}
          value={token}
          onChange={e=>setToken(e.target.value)}
          placeholder="Paste or scan the rotating QR payload displayed at the gate kiosk…"
          style={{fontFamily:'monospace',fontSize:12}}
        />
      </label>

      <div className="info-strip" style={{fontSize:12,display:'flex',alignItems:'center',gap:8}}>
        <QrCode size={14}/>
        <span>Single-use nonce protected · bound to your active site assignment &amp; device ID.</span>
      </div>
      {err&&<div className="alert error" role="alert" style={{margin:0}}>{err}</div>}
    </div>
  </Dialog>;
}
