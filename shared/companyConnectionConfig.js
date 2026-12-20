// Parse the deliberately narrow object-of-string connection configuration.
// JSON.parse alone silently accepts duplicate keys, which can hide a principal.
export function parseCompanyConnectionConfig(raw) {
 const invalid=()=>{throw new Error('Company database connection configuration is invalid.')};
 if(typeof raw!=='string')return invalid();
 let pos=0;
 const whitespace=()=>{while(pos<raw.length&&/[\x20\t\r\n]/.test(raw[pos]))pos++};
 const take=char=>{whitespace();if(raw[pos++]!==char)invalid()};
 const string=()=>{
  whitespace();const pattern=/"(?:[^"\\\u0000-\u001f]|\\(?:["\\/bfnrt]|u[0-9a-fA-F]{4}))*"/y;
  pattern.lastIndex=pos;const match=pattern.exec(raw);if(!match)invalid();
  pos=pattern.lastIndex;return JSON.parse(match[0]);
 };
 const mapping=Object.create(null),seen=new Set();take('{');whitespace();
 if(raw[pos]!=='}')for(;;){
  const id=string(),key=id.toLowerCase();take(':');const value=string();
  if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)||seen.has(key)||!value.trim()||seen.size>=1000)invalid();
  seen.add(key);mapping[key]=value;whitespace();
  if(raw[pos]!==',')break;pos++;
 }
 take('}');whitespace();if(pos!==raw.length||!seen.size)invalid();
 return mapping;
}
