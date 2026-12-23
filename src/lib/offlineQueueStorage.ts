const MAX_OFFLINE_PUNCHES=50;

export function readOfflinePunchQueue<T>(storage:Pick<Storage,'getItem'>,key:string):T[]{
  try{
    const raw=storage.getItem(key);
    if(raw===null)return [];
    const parsed:unknown=JSON.parse(raw);
    if(!Array.isArray(parsed))throw new Error('Invalid queue');
    return parsed as T[];
  }catch{
    throw new Error('Could not read offline punches on this device. Existing data has not been changed; check browser storage.');
  }
}

export function pendingPunchDirection(items:{direction:'IN'|'OUT';occurredAt:string}[],lastPunchAt?:string|null){
  const latest=items.reduce<(typeof items)[number]|null>((a,b)=>!a||Date.parse(b.occurredAt)>Date.parse(a.occurredAt)?b:a,null);
  return latest&&(!lastPunchAt||Date.parse(latest.occurredAt)>Date.parse(lastPunchAt))?latest.direction:null;
}

export function writeOfflinePunchQueue(storage:Pick<Storage,'setItem'>,key:string,items:unknown[]):void{
  if(!key)throw new Error('Sign in before saving an offline punch.');
  if(items.length>MAX_OFFLINE_PUNCHES)throw new Error('The offline punch queue is full. Reconnect and sync it before saving another punch.');
  try{
    storage.setItem(key,JSON.stringify(items));
  }catch{
    throw new Error('Could not save the offline punch on this device. Check browser storage and try again.');
  }
}
