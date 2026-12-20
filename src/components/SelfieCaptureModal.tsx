import {Camera,CheckCircle2,RefreshCw,Upload} from 'lucide-react';
import {useEffect,useRef,useState} from 'react';
import {Dialog} from './ui';

function downscaleImageToJpeg(img:HTMLImageElement|HTMLVideoElement,srcW:number,srcH:number):string{
  const maxW=320,maxH=240;
  const ratio=Math.min(maxW/Math.max(1,srcW),maxH/Math.max(1,srcH),1);
  const w=Math.max(64,Math.round(srcW*ratio));
  const h=Math.max(48,Math.round(srcH*ratio));
  const canvas=document.createElement('canvas');
  canvas.width=w;
  canvas.height=h;
  const ctx=canvas.getContext('2d');
  if(!ctx)throw new Error('Camera capture canvas is unavailable.');
  ctx.drawImage(img,0,0,w,h);
  return canvas.toDataURL('image/jpeg',0.72);
}

export function SelfieCaptureModal({
  open,
  title='Selfie Verification',
  subtitle='Capture a live photo to verify your attendance punch. Downscaled automatically for fast, secure storage.',
  confirmLabel='Confirm & Punch',
  onClose,
  onCapture
}:{
  open:boolean;
  title?:string;
  subtitle?:string;
  confirmLabel?:string;
  onClose:()=>void;
  onCapture:(dataUrl:string)=>void;
}){
  const videoRef=useRef<HTMLVideoElement|null>(null);
  const streamRef=useRef<MediaStream|null>(null);
  const [preview,setPreview]=useState<string|null>(null);
  const [camReady,setCamReady]=useState(false);
  const [camError,setCamError]=useState('');

  const stopCamera=()=>{
    if(streamRef.current){
      for(const track of streamRef.current.getTracks())track.stop();
      streamRef.current=null;
    }
    setCamReady(false);
  };

  useEffect(()=>{
    if(!open){
      stopCamera();
      setPreview(null);
      setCamError('');
      return;
    }
    if(preview)return;
    let active=true;
    if(typeof navigator==='undefined'||!navigator.mediaDevices?.getUserMedia){
      setCamError('Camera API unavailable in this browser. Upload a photo instead.');
      return;
    }
    navigator.mediaDevices.getUserMedia({video:{facingMode:'user',width:{ideal:320},height:{ideal:240}},audio:false})
      .then(stream=>{
        if(!active){for(const t of stream.getTracks())t.stop();return;}
        streamRef.current=stream;
        if(videoRef.current){
          videoRef.current.srcObject=stream;
          void videoRef.current.play().catch(()=>{});
        }
        setCamReady(true);
        setCamError('');
      })
      .catch(()=>{
        if(active)setCamError('Camera permission denied or no webcam detected. Use "Upload Photo" below.');
      });
    return()=>{active=false;stopCamera()};
  },[open,preview]);

  function captureFrame(){
    const v=videoRef.current;
    if(!v||!v.videoWidth)return;
    try{
      const dataUrl=downscaleImageToJpeg(v,v.videoWidth,v.videoHeight);
      stopCamera();
      setPreview(dataUrl);
    }catch(e){
      setCamError((e as Error).message);
    }
  }

  function handleFileUpload(file?:File|null){
    if(!file)return;
    if(!file.type.startsWith('image/')){setCamError('Please select a JPEG, PNG, or WebP image.');return;}
    const reader=new FileReader();
    reader.onload=()=>{
      const img=new Image();
      img.onload=()=>{
        try{
          const dataUrl=downscaleImageToJpeg(img,img.width,img.height);
          stopCamera();
          setPreview(dataUrl);
          setCamError('');
        }catch(e){setCamError((e as Error).message)}
      };
      img.onerror=()=>setCamError('Unable to decode selected image.');
      img.src=String(reader.result||'');
    };
    reader.readAsDataURL(file);
  }

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={title}
      sub={subtitle}
      footer={
        <>
          <button type="button" className="button" onClick={onClose}>Cancel</button>
          {preview?(
            <>
              <button type="button" className="button" onClick={()=>{setPreview(null);setCamError('')}}>
                <RefreshCw size={14}/> Retake
              </button>
              <button type="button" className="button primary" onClick={()=>{const p=preview;setPreview(null);onCapture(p)}}>
                <CheckCircle2 size={14}/> {confirmLabel}
              </button>
            </>
          ):(
            <button type="button" className="button primary" disabled={!camReady} onClick={captureFrame}>
              <Camera size={14}/> Capture Photo
            </button>
          )}
        </>
      }
    >
      <div style={{display:'flex',flexDirection:'column',gap:12,alignItems:'center'}}>
        <div style={{width:'100%',maxWidth:360,aspectRatio:'4 / 3',borderRadius:12,overflow:'hidden',background:'#0f172a',border:'1px solid #cbd5e1',display:'flex',alignItems:'center',justifyContent:'center',position:'relative'}}>
          {preview?(
            <img src={preview} alt="Captured selfie preview" style={{width:'100%',height:'100%',objectFit:'cover'}}/>
          ):(
            <video ref={videoRef} playsInline muted style={{width:'100%',height:'100%',objectFit:'cover',transform:'scaleX(-1)'}}/>
          )}
          {!preview&&!camReady&&!camError&&<span style={{position:'absolute',color:'#cbd5e1',fontSize:13}}>Starting camera…</span>}
        </div>
        {camError&&<div className="alert warn" style={{width:'100%'}}>{camError}</div>}
        {!preview&&(
          <label className="button" style={{cursor:'pointer',width:'fit-content'}}>
            <Upload size={14}/> Upload Photo Fallback
            <input type="file" accept="image/jpeg,image/png,image/webp" capture="user" style={{display:'none'}} onChange={e=>handleFileUpload(e.target.files?.[0])}/>
          </label>
        )}
      </div>
    </Dialog>
  );
}
