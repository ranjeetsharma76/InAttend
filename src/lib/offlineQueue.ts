import {useEffect,useState} from 'react';
import {api} from '../api';
import {writeOfflinePunchQueue} from './offlineQueueStorage';
import {syncQueueBatches} from './offlineQueueSync';

export type OfflinePunchItem={
  clientEventId:string;
  direction:'IN'|'OUT';
  occurredAt:string;
  workMode:'Site'|'WFH'|'Office'|'Duty';
  latitude?:number|null;
  longitude?:number|null;
  accuracyM?:number|null;
  selfieData?:string|null;
  locationNote?:string|null;
};

export type SyncResult={
  syncedCount:number;
  duplicateCount:number;
  rejectedCount:number;
  synced:{clientEventId:string;id:string}[];
  duplicates:{clientEventId:string;id:string}[];
  rejected:{clientEventId:string;error:string}[];
};

const LEGACY_STORAGE_KEY='inattend.offline.punches.v1';
const STORAGE_PREFIX='inattend.offline.punches.v2.';
const EVENT_NAME='inattend:offline-queue-changed';
const SYNC_EVENT_NAME='inattend:offline-queue-synced';
const USER_EVENT_NAME='inattend:offline-queue-user';
let activeUserId='';
let userGeneration=0;
let inFlight:{generation:number;promise:Promise<SyncResult>}|null=null;

function currentStorageKey(){
  return activeUserId?`${STORAGE_PREFIX}${activeUserId}`:'';
}

function notifyChange(){
  if(typeof window!=='undefined'){
    window.dispatchEvent(new CustomEvent(EVENT_NAME));
  }
}

export function setOfflineQueueUser(userId:string){
  const next=String(userId||'').trim();
  const changed=next!==activeUserId;
  if(changed)userGeneration++;
  activeUserId=next;
  try{localStorage.removeItem(LEGACY_STORAGE_KEY)}catch{}
  notifyChange();
  if(changed&&typeof window!=='undefined')window.dispatchEvent(new CustomEvent(USER_EVENT_NAME));
}

export function clearOfflineQueueForUser(userId?:string){
  const target=String(userId||activeUserId||'').trim();
  try{
    if(target)localStorage.removeItem(`${STORAGE_PREFIX}${target}`);
    localStorage.removeItem(LEGACY_STORAGE_KEY);
  }catch{}
  activeUserId='';
  userGeneration++;
  notifyChange();
}

export function getOfflinePunches():OfflinePunchItem[]{
  const key=currentStorageKey();
  if(!key)return [];
  try{
    const raw=localStorage.getItem(key);
    if(!raw)return [];
    const parsed=JSON.parse(raw);
    return Array.isArray(parsed)?parsed:[];
  }catch{
    return [];
  }
}

function saveOfflinePunches(items:OfflinePunchItem[]){
  const key=currentStorageKey();
  writeOfflinePunchQueue(localStorage,key,items);
  notifyChange();
}

export function enqueueOfflinePunch(input:Omit<OfflinePunchItem,'clientEventId'|'occurredAt'>&{occurredAt?:string}):OfflinePunchItem{
  const item:OfflinePunchItem={
    clientEventId:`off-${Date.now()}-${Math.random().toString(36).slice(2,10)}`,
    direction:input.direction,
    occurredAt:input.occurredAt||new Date().toISOString(),
    workMode:input.workMode||'Duty',
    latitude:input.latitude??null,
    longitude:input.longitude??null,
    accuracyM:input.accuracyM??null,
    selfieData:input.selfieData??null,
    locationNote:input.locationNote??null,
  };
  const next=[...getOfflinePunches(),item];
  saveOfflinePunches(next);
  return item;
}

export function clearOfflinePunch(clientEventId:string){
  saveOfflinePunches(getOfflinePunches().filter(p=>p.clientEventId!==clientEventId));
}

export async function syncOfflinePunches():Promise<SyncResult>{
  const generation=userGeneration;
  if(inFlight?.generation===generation)return inFlight.promise;
  const items=getOfflinePunches();
  if(!items.length){
    return {syncedCount:0,duplicateCount:0,rejectedCount:0,synced:[],duplicates:[],rejected:[]};
  }
  const ensureSameUser=()=>{if(generation!==userGeneration)throw new Error('Account changed during offline sync.');};
  const promise=syncQueueBatches(items,async batch=>{
    ensureSameUser();
    const res=await api<SyncResult>('/self/punches/sync',{method:'POST',body:JSON.stringify({punches:batch})});
    ensureSameUser();
    return res;
  },doneIds=>{
    ensureSameUser();
    saveOfflinePunches(getOfflinePunches().filter(p=>!doneIds.has(p.clientEventId)));
    window.dispatchEvent(new CustomEvent(SYNC_EVENT_NAME));
  });
  inFlight={generation,promise};
  try{return await promise}finally{if(inFlight?.promise===promise)inFlight=null}
}

export function useOfflinePunchQueue(){
  const [items,setItems]=useState<OfflinePunchItem[]>(()=>getOfflinePunches());
  const [online,setOnline]=useState(()=>typeof navigator==='undefined'?true:navigator.onLine);
  const [syncing,setSyncing]=useState(false);
  const [lastSyncMsg,setLastSyncMsg]=useState('');
  const [syncRevision,setSyncRevision]=useState(0);

  useEffect(()=>{
    const reload=()=>setItems(getOfflinePunches());
    const onSynced=()=>setSyncRevision(value=>value+1);
    const onOnline=async()=>{
      setOnline(true);
      if(getOfflinePunches().length){
        setSyncing(true);
        try{
          const res=await syncOfflinePunches();
          const parts:string[]=[];
          if(res.syncedCount)parts.push(`${res.syncedCount} synced`);
          if(res.duplicateCount)parts.push(`${res.duplicateCount} already synced`);
          if(res.rejectedCount)parts.push(`${res.rejectedCount} rejected; review the queue`);
          if(parts.length)setLastSyncMsg(`Automatic offline sync: ${parts.join(', ')}.`);
        }catch{setLastSyncMsg('Automatic offline sync failed. Unsynced punches remain on this device; try Sync now.')}finally{setSyncing(false)}
      }
    };
    const onUser=()=>{if(activeUserId&&(typeof navigator==='undefined'||navigator.onLine))void onOnline()};
    const onOffline=()=>setOnline(false);
    window.addEventListener(EVENT_NAME,reload);
    window.addEventListener(SYNC_EVENT_NAME,onSynced);
    window.addEventListener('storage',reload);
    window.addEventListener('online',onOnline);
    window.addEventListener(USER_EVENT_NAME,onUser);
    window.addEventListener('offline',onOffline);
    if(activeUserId&&(typeof navigator==='undefined'||navigator.onLine))void onOnline();
    return()=>{
      window.removeEventListener(EVENT_NAME,reload);
      window.removeEventListener(SYNC_EVENT_NAME,onSynced);
      window.removeEventListener('storage',reload);
      window.removeEventListener('online',onOnline);
      window.removeEventListener(USER_EVENT_NAME,onUser);
      window.removeEventListener('offline',onOffline);
    };
  },[]);

  async function syncNow(){
    setSyncing(true);
    setLastSyncMsg('');
    try{
      const res=await syncOfflinePunches();
      const parts:string[]=[];
      if(res.syncedCount)parts.push(`${res.syncedCount} synced`);
      if(res.duplicateCount)parts.push(`${res.duplicateCount} already synced`);
      if(res.rejectedCount)parts.push(`${res.rejectedCount} rejected`);
      setLastSyncMsg(parts.length?`Offline sync complete: ${parts.join(', ')}.`:'No queued punches to sync.');
      return res;
    }finally{
      setSyncing(false);
    }
  }

  return {items,online,syncing,lastSyncMsg,syncNow,syncRevision};
}
