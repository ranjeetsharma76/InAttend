import {CloudUpload,Download,RefreshCw,Share,WifiOff} from 'lucide-react';
import {useEffect,useState} from 'react';
import {assignLegacyOfflinePunchesToCurrentCompany,useOfflinePunchQueue} from '../lib/offlineQueue';
import {useApp} from '../lib/context';
import {Dialog} from './ui';

interface BeforeInstallPromptEvent extends Event{
  readonly platforms:string[];
  readonly userChoice:Promise<{outcome:'accepted'|'dismissed';platform:string}>;
  prompt():Promise<void>;
}

export function usePWAInstall(){
  const [deferredPrompt,setDeferredPrompt]=useState<BeforeInstallPromptEvent|null>(null);
  const [isInstalled,setIsInstalled]=useState(false);
  const [isIOS,setIsIOS]=useState(false);

  useEffect(()=>{
    const standalone=window.matchMedia('(display-mode: standalone)').matches||(window.navigator as unknown as {standalone?:boolean}).standalone===true;
    setIsInstalled(standalone);
    const ua=window.navigator.userAgent;
    const ios=/iPad|iPhone|iPod/.test(ua)||(navigator.platform==='MacIntel'&&navigator.maxTouchPoints>1);
    setIsIOS(ios&&!standalone);

    const onBeforeInstall=(e:Event)=>{
      e.preventDefault();
      setDeferredPrompt(e as BeforeInstallPromptEvent);
    };
    const onInstalled=()=>{
      setIsInstalled(true);
      setDeferredPrompt(null);
    };
    window.addEventListener('beforeinstallprompt',onBeforeInstall);
    window.addEventListener('appinstalled',onInstalled);
    return()=>{
      window.removeEventListener('beforeinstallprompt',onBeforeInstall);
      window.removeEventListener('appinstalled',onInstalled);
    };
  },[]);

  async function install(){
    if(!deferredPrompt)return false;
    await deferredPrompt.prompt();
    const {outcome}=await deferredPrompt.userChoice;
    if(outcome==='accepted')setDeferredPrompt(null);
    return outcome==='accepted';
  }

  return {canInstall:Boolean(deferredPrompt),isIOS,isInstalled,install};
}

export function PWAInstallButton(){
  const {canInstall,isIOS,isInstalled,install}=usePWAInstall();
  const [iosGuide,setIosGuide]=useState(false);

  if(isInstalled||(!canInstall&&!isIOS))return null;

  return <>
    <button
      type="button"
      className="icon-btn"
      title={isIOS?'Add InAttend to Home Screen':'Install InAttend app'}
      aria-label="Install InAttend app"
      onClick={()=>{if(isIOS)setIosGuide(true);else void install()}}
    >
      <Download size={15}/>
    </button>
    <Dialog
      open={iosGuide}
      onClose={()=>setIosGuide(false)}
      title="Install InAttend on iOS"
      sub="Add InAttend to your home screen for one-tap mobile punching and offline queue support."
      footer={<button type="button" className="button primary" onClick={()=>setIosGuide(false)}>Done</button>}
    >
      <ol style={{margin:'4px 0 0',paddingLeft:18,display:'grid',gap:8,fontSize:13}}>
        <li>Tap the <strong>Share</strong> icon <Share size={13} style={{display:'inline',verticalAlign:'text-bottom'}}/> in Safari’s toolbar.</li>
        <li>Scroll down and tap <strong>Add to Home Screen</strong>.</li>
        <li>Tap <strong>Add</strong> to launch InAttend as a standalone app.</li>
      </ol>
    </Dialog>
  </>;
}

export function OfflineIndicator(){
  const {items,legacyItems,storageError,online,syncing,lastSyncMsg,syncNow}=useOfflinePunchQueue();
  const {companyName}=useApp();
  const [syncErr,setSyncErr]=useState('');

  async function handleSync(){
    setSyncErr('');
    try{
      await syncNow();
    }catch(e){
      setSyncErr((e as Error).message);
    }
  }

  function assignLegacy(){
    if(!window.confirm(`Assign the ${legacyItems.length} older offline punch${legacyItems.length===1?'':'es'} to ${companyName}? Only continue if these punches were recorded for this company.`))return;
    try{assignLegacyOfflinePunchesToCurrentCompany();setSyncErr('')}
    catch(e){setSyncErr((e as Error).message)}
  }

  if(online&&!items.length&&!legacyItems.length&&!storageError&&!lastSyncMsg&&!syncErr)return null;

  return <div style={{margin:'0 0 12px',display:'grid',gap:6}}>
    {storageError&&<div className="alert error" role="alert" style={{margin:0}}>{storageError}</div>}
    {legacyItems.length>0&&<div className="alert warn" role="alert" style={{margin:0}}>
      <span>{legacyItems.length} older offline punch{legacyItems.length===1?' has':'es have'} no company recorded and cannot sync until assigned to the correct company. Select that company before continuing. </span>
      <button type="button" className="button sm" onClick={assignLegacy}>Assign to {companyName}</button>
    </div>}
    {!online&&<div className="alert warn" role="status" style={{margin:0,display:'flex',alignItems:'center',justifyContent:'space-between',gap:10,flexWrap:'wrap'}}>
      <span style={{display:'inline-flex',alignItems:'center',gap:8}}>
        <WifiOff size={15}/>
        <span>
          <strong>Offline mode active.</strong> Field punches are queued locally on this device{items.length?` (${items.length} queued)`:''} and will sync automatically when connectivity returns.
        </span>
      </span>
    </div>}
    {online&&items.length>0&&<div className="alert" role="status" style={{margin:0,display:'flex',alignItems:'center',justifyContent:'space-between',gap:10,flexWrap:'wrap'}}>
      <span style={{display:'inline-flex',alignItems:'center',gap:8}}>
        <CloudUpload size={15}/>
        <span><strong>{items.length} offline punch{items.length===1?'':'es'}</strong> waiting to sync to InAttend.</span>
      </span>
      <button type="button" className="button sm primary" disabled={syncing} onClick={()=>void handleSync()}>
        <RefreshCw size={12}/>{syncing?'Syncing…':'Sync now'}
      </button>
    </div>}
    {lastSyncMsg&&<div className="alert" role="status" style={{margin:0}}>{lastSyncMsg}</div>}
    {syncErr&&<div className="alert error" role="alert" style={{margin:0}}>{syncErr}</div>}
  </div>;
}
