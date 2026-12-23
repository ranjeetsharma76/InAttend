import {readOfflinePunchQueue,writeOfflinePunchQueue} from './offlineQueueStorage';

export const LEGACY_KIOSK_QUEUE_KEY='inattend.kiosk.offline.v1';
const PREFIX='inattend.kiosk.offline.v2.';

export function kioskQueueKey(userId:string,companyId:string){
 if(!userId||!companyId)throw new Error('Sign in and select a company before using the kiosk queue.');
 return `${PREFIX}${encodeURIComponent(userId)}:${encodeURIComponent(companyId)}`;
}

export function kioskQueueCount(storage:Storage,userId:string){
 const prefix=`${PREFIX}${encodeURIComponent(userId)}:`;
 let count=readOfflinePunchQueue(storage,LEGACY_KIOSK_QUEUE_KEY).length;
 for(let i=0;i<storage.length;i++){const key=storage.key(i);if(key?.startsWith(prefix))count+=readOfflinePunchQueue(storage,key).length}
 return count;
}

export function clearKioskQueues(storage:Storage,userId:string){
 const prefix=`${PREFIX}${encodeURIComponent(userId)}:`;
 const keys=Array.from({length:storage.length},(_,i)=>storage.key(i)).filter((key):key is string=>!!key&&key.startsWith(prefix));
 for(const key of keys)storage.removeItem(key);
 storage.removeItem(LEGACY_KIOSK_QUEUE_KEY);
}

export function assignLegacyKioskQueue<T extends {clientId:string}>(storage:Storage,key:string){
 const old=readOfflinePunchQueue<T>(storage,LEGACY_KIOSK_QUEUE_KEY),current=readOfflinePunchQueue<T>(storage,key);
 const ids=new Set(current.map(item=>item.clientId));
 const combined=[...current,...old.filter(item=>!ids.has(item.clientId))];
 writeOfflinePunchQueue(storage,key,combined);
 storage.removeItem(LEGACY_KIOSK_QUEUE_KEY);
 return combined;
}
