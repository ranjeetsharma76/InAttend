// Active company is sent on every request; the server checks the user holds a role there.
let activeCompany='';
export const setActiveCompany=(id:string)=>{activeCompany=id;try{sessionStorage.setItem('inattend.company',id)}catch{}};
export const storedCompany=()=>{try{return sessionStorage.getItem('inattend.company')||''}catch{return ''}};
const SESSION_EXPIRED_EVENT='inattend:session-expired';
let lastExpiredDispatch=0;
function notifySessionExpired(path:string){
  if(/^\/(?:login|logout|me|status|setup)(?:\/|\?|$)/.test(path))return;
  const now=Date.now();
  if(now-lastExpiredDispatch<1500)return;
  lastExpiredDispatch=now;
  if(typeof window!=='undefined'){
    window.dispatchEvent(new CustomEvent(SESSION_EXPIRED_EVENT));
  }
}

function isEmbeddedIframe(){
  try{return typeof window!=='undefined'&&window.self!==window.top}catch{return true}
}

export async function api<T>(path:string, options:RequestInit={}):Promise<T> {
  const response=await fetch(`/api${path}`,{credentials:'include',...options,headers:{...(options.body?{'Content-Type':'application/json'}:{}),...(activeCompany?{'X-Company-Id':activeCompany}:{}),...(isEmbeddedIframe()?{'X-Embedded-Context':'iframe'}:{}),...options.headers}});
  if(response.status===401)notifySessionExpired(path);
  if(response.ok&&String(options.method||'GET').toUpperCase()!=='GET'&&/^\/team\/(?:leave|regularizations|work-modes|overtime|swaps|comp-off|holidays|expenses|loans)\//.test(path)&&typeof window!=='undefined')window.dispatchEvent(new Event('inattend:approvals-changed'));
  if(response.status===204)return undefined as T;
  const text=await response.text();
  let data:Record<string,unknown>={};
  if(text){
    try{data=JSON.parse(text)}catch{if(response.ok)throw new Error('Unexpected response from API.');}
  }
  if(!response.ok)throw new Error((typeof data.error==='string'&&data.error)||`Request failed (${response.status}).`);
  return data as T;
}
export async function apiText(path:string):Promise<string>{
 const response=await fetch(`/api${path}`,{credentials:'include',headers:activeCompany?{'X-Company-Id':activeCompany}:{}});
 if(response.status===401)notifySessionExpired(path);
 if(!response.ok){const data=await response.json().catch(()=>({}));throw new Error(data.error||`Request failed (${response.status}).`)}
 return response.text();
}
