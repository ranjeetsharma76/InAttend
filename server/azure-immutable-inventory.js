import {createHash,timingSafeEqual} from 'node:crypto';
import {lookup} from 'node:dns/promises';
import https from 'node:https';
import {ManagedIdentityCredential} from '@azure/identity';
import {isPrivateOrRestrictedHost} from './modules/integrations/ssrfGuard.js';

const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const failed=()=>new Error('Azure immutable inventory verification failed.');
const limit=1024*1024;

export function validateAzureInventoryConfig(c){
 if(!c||!uuid.test(c.installationId||'')||!/^[a-z0-9]{3,24}$/.test(c.account||'')||
    !/^[a-z0-9](?:[a-z0-9-]{1,61})[a-z0-9]$/.test(c.container||'')||c.container.includes('--')||
    typeof c.blob!=='string'||c.blob.length>512||!c.blob.split('/').every(x=>x!=='.'&&x!=='..'&&/^[A-Za-z0-9._-]+$/.test(x))||
    typeof c.versionId!=='string'||c.versionId.length>80||!/^[0-9T:.Z-]+$/.test(c.versionId)||
    typeof c.sha256!=='string'||!/^[a-f0-9]{64}$/.test(c.sha256)||!Number.isSafeInteger(c.sequence)||c.sequence<1||
    (c.managedIdentityClientId!==undefined&&!uuid.test(c.managedIdentityClientId)))throw failed();
 return Object.freeze({...c});
}

export function verifyAzureInventoryResponse(response,config,nowMs=Date.now()){
 const c=validateAzureInventoryConfig(config),headers=response?.headers,body=response?.body;
 if(response?.status!==200||!headers||!Buffer.isBuffer(body)||body.length===0||body.length>limit||!Number.isSafeInteger(nowMs)||
    headers['x-ms-version-id']!==c.versionId||String(headers['x-ms-immutability-policy-mode']||'').toLowerCase()!=='locked')throw failed();
 const until=Date.parse(headers['x-ms-immutability-policy-until-date']||'');
 if(!Number.isFinite(until)||until<=nowMs+60000)throw failed();
 const actual=createHash('sha256').update(body).digest(),expected=Buffer.from(c.sha256,'hex');
 if(!timingSafeEqual(actual,expected))throw failed();
 let record;try{record=JSON.parse(body.toString('utf8'))}catch{throw failed()}
 if(!record||record.version!==1||typeof record.installationId!=='string'||record.installationId.toLowerCase()!==c.installationId.toLowerCase()||record.sequence!==c.sequence)throw failed();
 return {authenticated:true,record};
}

async function readBlob(url,token){
 const addresses=await lookup(url.hostname,{all:true,verbatim:true});
 if(!addresses.length||addresses.some(x=>isPrivateOrRestrictedHost(x.address)))throw failed();
 const selected=addresses[0];
 return new Promise((resolve,reject)=>{
  const request=https.request(url,{method:'GET',headers:{authorization:`Bearer ${token}`,'x-ms-version':'2021-12-02'},
   family:selected.family,autoSelectFamily:false,lookup:(_hostname,_options,cb)=>cb(null,selected.address,selected.family),timeout:15000},response=>{
   const chunks=[];let size=0;
   response.on('data',chunk=>{size+=chunk.length;if(size>limit)request.destroy(failed());else chunks.push(chunk)});
   response.on('end',()=>resolve({status:response.statusCode,headers:response.headers,body:Buffer.concat(chunks)}));
   response.on('error',()=>reject(failed()));
  });
  request.on('timeout',()=>request.destroy(failed()));request.on('error',()=>reject(failed()));request.end();
 });
}

// Only a managed identity is used by this provider; it never writes Azure data.
export function createAzureImmutableInventoryProvider(config){
 const c=validateAzureInventoryConfig(config);
 const credential=c.managedIdentityClientId?new ManagedIdentityCredential(c.managedIdentityClientId):new ManagedIdentityCredential();
 const url=new URL(`https://${c.account}.blob.core.windows.net/${c.container}/${c.blob.split('/').map(encodeURIComponent).join('/')}`);
 url.searchParams.set('versionid',c.versionId);
 return Object.freeze({async fetchVerifiedCompanyInventory({installationId}={}){
  if(typeof installationId!=='string'||installationId.toLowerCase()!==c.installationId.toLowerCase())throw failed();
  let access;try{access=await credential.getToken('https://storage.azure.com/.default')}catch{throw failed()}
  if(typeof access?.token!=='string'||!access.token||/[\r\n]/.test(access.token)||!Number.isFinite(access.expiresOnTimestamp)||access.expiresOnTimestamp<=Date.now()+60000)throw failed();
  const response=await readBlob(url,access.token);
  return verifyAzureInventoryResponse(response,c);
 }});
}
