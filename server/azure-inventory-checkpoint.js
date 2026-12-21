// Read-only checkpoint protocol. The authority must be separately authenticated
// and rollback-resistant; this module cannot establish that property by itself.
import {createAzureImmutableInventoryProvider,validateAzureInventoryConfig} from './azure-immutable-inventory.js';
const bad=()=>new Error('Independent inventory checkpoint verification failed.');
const fields=['installationId','account','container','blob','versionId','sha256','sequence'];

function check(response,pins,nowMs,maxAgeMs){
 const record=response?.record,updated=typeof record?.updatedAt==='string'?Date.parse(record.updatedAt):NaN;
 if(!Number.isSafeInteger(nowMs)||response?.authenticated!==true||typeof response.versionToken!=='string'||!response.versionToken||response.versionToken.length>512||
    !record||!Number.isSafeInteger(record.sequence)||record.sequence<1||!Number.isFinite(updated)||updated>nowMs+60000||nowMs-updated>maxAgeMs||
    fields.some(k=>record[k]!==pins[k]))throw bad();
 return {versionToken:response.versionToken,record:Object.fromEntries([...fields,'updatedAt'].map(k=>[k,record[k]]))};
}

// Fail if the independently managed head changes while the pinned blob is read.
// This tests adapter contracts; it does not prove the checkpoint store is independent.
export async function readInventoryWithCheckpoint({pins,inventoryProvider,checkpointAuthority,now=Date.now,maxAgeMs=86400000}){
 const c=validateAzureInventoryConfig(pins);
 if(typeof now!=='function'||!Number.isSafeInteger(maxAgeMs)||maxAgeMs<=0||
    typeof inventoryProvider?.fetchVerifiedCompanyInventory!=='function'||typeof checkpointAuthority?.readVerifiedHead!=='function')throw bad();
 let first,value,last;
 try{
  first=check(await checkpointAuthority.readVerifiedHead({installationId:c.installationId}),c,now(),maxAgeMs);
  value=await inventoryProvider.fetchVerifiedCompanyInventory({installationId:c.installationId});
  last=check(await checkpointAuthority.readVerifiedHead({installationId:c.installationId}),c,now(),maxAgeMs);
 }catch{throw bad()}
 if(JSON.stringify(first)!==JSON.stringify(last)||value?.authenticated!==true||value.record?.sequence!==c.sequence||
    typeof value.record?.installationId!=='string'||value.record.installationId.toLowerCase()!==c.installationId.toLowerCase())throw bad();
 return {authenticated:true,record:value.record};
}

// No authority is provided by default and production startup does not call this.
export function createRollbackCheckedAzureInventoryProvider(pins,checkpointAuthority){
 const c=validateAzureInventoryConfig(pins),inventoryProvider=createAzureImmutableInventoryProvider(c);
 if(typeof checkpointAuthority?.readVerifiedHead!=='function')throw bad();
 return Object.freeze({fetchVerifiedCompanyInventory:({installationId}={})=>{
  if(typeof installationId!=='string'||installationId.toLowerCase()!==c.installationId.toLowerCase())throw bad();
  return readInventoryWithCheckpoint({pins:c,inventoryProvider,checkpointAuthority});
 }});
}
