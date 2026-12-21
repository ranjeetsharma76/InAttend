import {validateAzureInventoryConfig} from './azure-immutable-inventory.js';

// Pure review plan only. This does not write, authenticate an authority, or
// make a checkpoint durable; callers must not treat its result as approval.
export function planCheckpointAdvance(current,candidate,{nowMs=Date.now()}={}){
 const reject=()=>{throw new Error('Inventory checkpoint advancement is invalid.')};
 if(!Number.isSafeInteger(nowMs)||!current||!candidate)return reject();
 let oldPins,nextPins;try{oldPins=validateAzureInventoryConfig(current);nextPins=validateAzureInventoryConfig(candidate)}catch{return reject()}
 if(typeof current.updatedAt!=='string'||typeof candidate.updatedAt!=='string'||!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?Z$/.test(current.updatedAt)||!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?Z$/.test(candidate.updatedAt))return reject();
 const oldTime=Date.parse(current.updatedAt),nextTime=Date.parse(candidate.updatedAt);
 if(!Number.isFinite(oldTime)||!Number.isFinite(nextTime)||oldTime>nowMs+60000||nextTime>nowMs+60000)return reject();
 for(const k of ['installationId','account','container','blob'])if(oldPins[k]!==nextPins[k])return reject();
 if(nextPins.sequence===oldPins.sequence){
  if(nextPins.versionId!==oldPins.versionId||nextPins.sha256!==oldPins.sha256||candidate.updatedAt!==current.updatedAt)return reject();
  return {status:'UNCHANGED',sequence:oldPins.sequence};
 }
 if(!Number.isSafeInteger(oldPins.sequence+1)||nextPins.sequence!==oldPins.sequence+1||nextTime<=oldTime||
    nextPins.versionId===oldPins.versionId||nextPins.sha256===oldPins.sha256||candidate.previous?.sequence!==oldPins.sequence||
    candidate.previous?.versionId!==oldPins.versionId||candidate.previous?.sha256!==oldPins.sha256)return reject();
 return {status:'REVIEW_REQUIRED',sequence:nextPins.sequence};
}
