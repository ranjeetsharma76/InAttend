import {AlertTriangle,CheckCircle2,Info,X} from 'lucide-react';
import {useEffect,useState} from 'react';

export type ToastTone='ok'|'warn'|'bad'|'info';
export interface ToastItem{
  id:string;
  tone:ToastTone;
  message:string;
}

const TOAST_EVENT='inattend:toast';

export function notifyToast(message:string,tone:ToastTone='info'){
  if(typeof window==='undefined')return;
  window.dispatchEvent(new CustomEvent(TOAST_EVENT,{detail:{message,tone}}));
}

export function ToastViewport(){
  const [items,setItems]=useState<ToastItem[]>([]);

  useEffect(()=>{
    const onToast=(e:Event)=>{
      const detail=(e as CustomEvent<{message?:string;tone?:ToastTone}>).detail;
      if(!detail?.message)return;
      const id=`${Date.now()}-${Math.random().toString(36).slice(2,7)}`;
      const item:ToastItem={id,tone:detail.tone||'info',message:detail.message};
      setItems(cur=>[...cur.slice(-3),item]);
      window.setTimeout(()=>{
        setItems(cur=>cur.filter(x=>x.id!==id));
      },4200);
    };
    window.addEventListener(TOAST_EVENT,onToast);
    return()=>window.removeEventListener(TOAST_EVENT,onToast);
  },[]);

  if(!items.length)return null;

  return <div className="toast-viewport" aria-live="polite" aria-atomic="false">
    {items.map(t=><div key={t.id} className={`toast-item toast-${t.tone}`} role={t.tone==='bad'?'alert':'status'}>
      <span className="toast-ico" aria-hidden="true">
        {t.tone==='ok'?<CheckCircle2 size={15}/>:t.tone==='bad'||t.tone==='warn'?<AlertTriangle size={15}/>:<Info size={15}/>}
      </span>
      <span className="toast-msg">{t.message}</span>
      <button type="button" className="toast-close" aria-label="Dismiss notification" onClick={()=>setItems(cur=>cur.filter(x=>x.id!==t.id))}>
        <X size={13}/>
      </button>
    </div>)}
  </div>;
}
