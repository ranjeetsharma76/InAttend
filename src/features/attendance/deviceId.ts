const DEVICE_STORAGE_KEY='inattend.client.device_id.v1';

export function getClientDeviceId():string{
  try{
    const existing=localStorage.getItem(DEVICE_STORAGE_KEY);
    if(existing&&existing.length>=8)return existing;
    const generated=typeof crypto!=='undefined'&&typeof crypto.randomUUID==='function'
      ?`web-${crypto.randomUUID()}`
      :`web-${Math.random().toString(36).slice(2,12)}-${Date.now().toString(36)}`;
    localStorage.setItem(DEVICE_STORAGE_KEY,generated);
    return generated;
  }catch{
    return 'web-ephemeral-device';
  }
}

export function newIdempotencyKey(prefix='att'):string{
  const uuid=typeof crypto!=='undefined'&&typeof crypto.randomUUID==='function'
    ?crypto.randomUUID()
    :`${Date.now().toString(36)}-${Math.random().toString(36).slice(2,12)}`;
  return `${prefix}-${uuid}`;
}
