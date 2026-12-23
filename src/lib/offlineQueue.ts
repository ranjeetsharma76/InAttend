import {useEffect,useState} from 'react';
import {api} from '../api';
import {readOfflinePunchQueue,writeOfflinePunchQueue} from './offlineQueueStorage';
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
const OLD_USER_PREFIX='inattend.offline.punches.v2.';
const STORAGE_PREFIX='inattend.offline.punches.v3.';
const EVENT_NAME='inattend:offline-queue-changed';
const SYNC_EVENT_NAME='inattend:offline-queue-synced';
const USER_EVENT_NAME='inattend:offline-queue-user';
let activeUserId='';
let activeCompanyId='';
let userGeneration=0;
let inFlight:{generation:number;promise:Promise<SyncResult>}|null=null;

function currentStorageKey(){
  return activeUserId&&activeCompanyId?`${STORAGE_PREFIX}${encodeURIComponent(activeUserId)}:${encodeURIComponent(activeCompanyId)}`:'';
}

function notifyChange(){
  if(typeof window!=='undefined'){
    window.dispatchEvent(new CustomEvent(EVENT_NAME));
  }
}

export function setOfflineQueueUser(userId:string,companyId:string){
  const next=String(userId||'').trim();
  const company=String(companyId||'').trim();
  const changed=next!==activeUserId||company!==activeCompanyId;
  if(changed)userGeneration++;
  activeUserId=next;
  activeCompanyId=company;
  try{localStorage.removeItem(LEGACY_STORAGE_KEY)}catch{}
  notifyChange();
  if(changed&&typeof window!=='undefined')window.dispatchEvent(new CustomEvent(USER_EVENT_NAME));
}

export function clearOfflineQueueForUser(userId?:string){
  const target=String(userId||activeUserId||'').trim();
  try{
    if(target){
      const prefix=`${STORAGE_PREFIX}${encodeURIComponent(target)}:`;
      const keys=Array.from({length:localStorage.length},(_,i)=>localStorage.key(i)).filter((key):key is string=>!!key&&key.startsWith(prefix));
      for(const key of keys)localStorage.removeItem(key);
      localStorage.removeItem(`${OLD_USER_PREFIX}${target}`);
    }
    localStorage.removeItem(LEGACY_STORAGE_KEY);
  }catch{}
  activeUserId='';
  activeCompanyId='';
  userGeneration++;
  notifyChange();
}

function readStoredQueue(key:string):OfflinePunchItem[]{
  return readOfflinePunchQueue<OfflinePunchItem>(localStorage,key);
}

export function getLegacyOfflinePunches():OfflinePunchItem[]{
  if(!activeUserId)return [];
  try{return readStoredQueue(`${OLD_USER_PREFIX}${activeUserId}`)}catch{return []}
}

export function getAllOfflinePunchCount(userId:string):number{
  if(!userId)return 0;
  const prefix=`${STORAGE_PREFIX}${encodeURIComponent(userId)}:`;
  let count=readStoredQueue(`${OLD_USER_PREFIX}${userId}`).length;
  for(let i=0;i<localStorage.length;i++){
    const key=localStorage.key(i);
    if(key?.startsWith(prefix))count+=readStoredQueue(key).length;
  }
  return count;
}

export function assignLegacyOfflinePunchesToCurrentCompany(){
  const key=currentStorageKey();
  if(!key)throw new Error('Sign in and select a company first.');
  const oldKey=`${OLD_USER_PREFIX}${activeUserId}`;
  const old=readStoredQueue(oldKey),current=readStoredQueue(key);
  const ids=new Set(current.map(item=>item.clientEventId));
  writeOfflinePunchQueue(localStorage,key,[...current,...old.filter(item=>!ids.has(item.clientEventId))]);
  localStorage.removeItem(oldKey);
  notifyChange();
}

export function getOfflinePunches():OfflinePunchItem[]{
  try{return readCurrentOfflinePunches()}catch{return []}
}

function readCurrentOfflinePunches():OfflinePunchItem[]{
  const key=currentStorageKey();
  if(!key)return [];
  return readStoredQueue(key);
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
  const next=[...readCurrentOfflinePunches(),item];
  saveOfflinePunches(next);
  return item;
}

export function clearOfflinePunch(clientEventId:string){
  saveOfflinePunches(readCurrentOfflinePunches().filter(p=>p.clientEventId!==clientEventId));
}

export async function syncOfflinePunches():Promise<SyncResult>{
  const generation=userGeneration;
  if(inFlight?.generation===generation)return inFlight.promise;
  const items=readCurrentOfflinePunches();
  if(!items.length){
    return {syncedCount:0,duplicateCount:0,rejectedCount:0,synced:[],duplicates:[],rejected:[]};
  }
  const ensureSameUser=()=>{if(generation!==userGeneration)throw new Error('Account or company changed during offline sync.');};
  const promise=syncQueueBatches(items,async batch=>{
    ensureSameUser();
    const res=await api<SyncResult>('/self/punches/sync',{method:'POST',body:JSON.stringify({punches:batch})});
    ensureSameUser();
    return res;
  },doneIds=>{
    ensureSameUser();
    saveOfflinePunches(readCurrentOfflinePunches().filter(p=>!doneIds.has(p.clientEventId)));
    window.dispatchEvent(new CustomEvent(SYNC_EVENT_NAME));
  });
  inFlight={generation,promise};
  try{return await promise}finally{if(inFlight?.promise===promise)inFlight=null}
}

function queueView(){
  try{return {items:readCurrentOfflinePunches(),legacyItems:activeUserId?readStoredQueue(`${OLD_USER_PREFIX}${activeUserId}`):[],storageError:''}}
  catch(error){return {items:[] as OfflinePunchItem[],legacyItems:[] as OfflinePunchItem[],storageError:(error as Error).message}}
}

export function useOfflinePunchQueue(){
  const [view,setView]=useState(queueView);
  const {items,legacyItems,storageError}=view;
  const [online,setOnline]=useState(()=>typeof navigator==='undefined'?true:navigator.onLine);
  const [syncing,setSyncing]=useState(false);
  const [lastSyncMsg,setLastSyncMsg]=useState('');
  const [syncRevision,setSyncRevision]=useState(0);

  useEffect(()=>{
    const reload=()=>setView(queueView());
    const onSynced=()=>setSyncRevision(value=>value+1);
    const onOnline=async()=>{
      setOnline(true);
      try{
       if(readCurrentOfflinePunches().length){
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
      }catch{reload()}
    };
    const onUser=()=>{if(activeUserId&&activeCompanyId&&(typeof navigator==='undefined'||navigator.onLine))void onOnline()};
    const onOffline=()=>setOnline(false);
    window.addEventListener(EVENT_NAME,reload);
    window.addEventListener(SYNC_EVENT_NAME,onSynced);
    window.addEventListener('storage',reload);
    window.addEventListener('online',onOnline);
    window.addEventListener(USER_EVENT_NAME,onUser);
    window.addEventListener('offline',onOffline);
    if(activeUserId&&activeCompanyId&&(typeof navigator==='undefined'||navigator.onLine))void onOnline();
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

  return {items,legacyItems,storageError,online,syncing,lastSyncMsg,syncNow,syncRevision};
}
