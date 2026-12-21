// Read-only effective impersonation audit; incomplete catalog visibility blocks.
const zero=x=>x===0||x===false;
const one=x=>x===1||x===true;
const bad=()=>({ok:false,usersChecked:0,loginsChecked:0});
const validNames=rows=>Array.isArray(rows)&&rows.length>0&&rows.every(r=>typeof r.name==='string'&&r.name.length>0&&r.name.length<=128)&&
 new Set(rows.map(r=>r.name.toLowerCase())).size===rows.length;

export async function inspectCompanyImpersonation(adminQuery,principalQuery,{server,database,databaseId,login}){
 if(typeof adminQuery!=='function'||typeof principalQuery!=='function'||typeof server!=='string'||!server||typeof database!=='string'||!database||
    !Number.isSafeInteger(databaseId)||databaseId<=4||typeof login!=='string'||!login)return bad();
 const admin=await adminQuery("SELECT CONVERT(nvarchar(128),SERVERPROPERTY('ServerName')) server_name,DB_NAME() database_name,DB_ID() database_id,HAS_PERMS_BY_NAME(DB_NAME(),N'DATABASE',N'VIEW DEFINITION') db_visible,HAS_PERMS_BY_NAME(NULL,NULL,N'VIEW ANY DEFINITION') server_visible");
 const actor=await principalQuery("SELECT CONVERT(nvarchar(128),SERVERPROPERTY('ServerName')) server_name,DB_NAME() database_name,DB_ID() database_id,ORIGINAL_LOGIN() login_name,USER_NAME() user_name");
 const same=r=>r&&r.server_name===server&&r.database_name===database&&Number(r.database_id)===databaseId;
 if(admin?.length!==1||actor?.length!==1||!same(admin[0])||!same(actor[0])||!one(admin[0].db_visible)||!one(admin[0].server_visible)||
    typeof actor[0].login_name!=='string'||actor[0].login_name.toLowerCase()!==login.toLowerCase()||typeof actor[0].user_name!=='string'||actor[0].user_name.toLowerCase()!==login.toLowerCase())return bad();
 const users=await adminQuery("SELECT name FROM sys.database_principals WHERE type IN(N'S',N'U',N'G',N'E',N'X') ORDER BY name");
 const logins=await adminQuery("SELECT name FROM sys.server_principals WHERE type IN(N'S',N'U',N'G',N'E',N'X') ORDER BY name");
 if(!validNames(users)||!validNames(logins)||!users.some(x=>x.name.toLowerCase()===login.toLowerCase())||!logins.some(x=>x.name.toLowerCase()===login.toLowerCase())||
    !['dbo','guest','sys','information_schema'].every(n=>users.some(x=>x.name.toLowerCase()===n)))return bad();
 async function scan(rows,kind){
  const names=rows.map(x=>x.name).filter(n=>n.toLowerCase()!==login.toLowerCase());let checked=0,ok=true;
  for(let i=0;i<names.length;i+=120){
   const chunk=names.slice(i,i+120);
   const sql=`SELECT v.name,HAS_PERMS_BY_NAME(QUOTENAME(v.name),N'${kind}',N'IMPERSONATE') AS allowed FROM (VALUES ${chunk.map(()=>'(?)').join(',')}) AS v(name)`;
   const found=await principalQuery(sql,chunk);
   if(!Array.isArray(found)||found.length!==chunk.length)return {ok:false,checked};
   const map=new Map(found.map(r=>[r.name,r.allowed]));if(map.size!==chunk.length)return {ok:false,checked};
   for(const name of chunk){checked++;if(!map.has(name)||!zero(map.get(name)))ok=false}
  }
  return {ok,checked};
 }
 const [u,l]=await Promise.all([scan(users,'USER'),scan(logins,'LOGIN')]);
 return {ok:u.ok&&l.ok,usersChecked:u.checked,loginsChecked:l.checked};
}
