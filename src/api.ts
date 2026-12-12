// Active company is sent on every request; the server checks the user holds a role there.
let activeCompany='';
export const setActiveCompany=(id:string)=>{activeCompany=id;try{sessionStorage.setItem('inattend.company',id)}catch{}};
export const storedCompany=()=>{try{return sessionStorage.getItem('inattend.company')||''}catch{return ''}};
export async function api<T>(path:string, options:RequestInit={}):Promise<T> {
  const response=await fetch(`/api${path}`,{...options,headers:{...(options.body?{'Content-Type':'application/json'}:{}),...(activeCompany?{'X-Company-Id':activeCompany}:{}),...options.headers}});
  if(response.status===204)return undefined as T;
  const data=await response.json().catch(()=>({}));
  if(!response.ok)throw new Error(data.error||`Request failed (${response.status}).`);
  return data as T;
}
export async function apiText(path:string):Promise<string>{
 const response=await fetch(`/api${path}`,{headers:activeCompany?{'X-Company-Id':activeCompany}:{}});
 if(!response.ok){const data=await response.json().catch(()=>({}));throw new Error(data.error||`Request failed (${response.status}).`)}
 return response.text();
}
