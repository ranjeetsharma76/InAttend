import test from 'node:test';
import assert from 'node:assert/strict';
import {inspectCompanyImpersonation} from '../server/mssql-company-impersonation-audit.js';
const target={server:'SQL',database:'company',databaseId:7,login:'run'};
function fixture({visibility=1,grant=false,missing=false}={}){
 const base={server_name:'SQL',database_name:'company',database_id:7};
 const admin=async sql=>{
  if(sql.includes('SERVERPROPERTY'))return [{...base,db_visible:1,server_visible:visibility}];
  if(sql.includes('sys.database_principals'))return ['dbo','guest','sys','information_schema','run','other'].map(name=>({name}));
  return ['run','other'].map(name=>({name}));
 };
 const actor=async(sql,args=[])=>{
  if(sql.includes('SERVERPROPERTY'))return [{...base,login_name:'run',user_name:'run'}];
  return args.slice(0,missing?-1:undefined).map(name=>({name,allowed:grant&&name==='other'?1:0}));
 };
 return {admin,actor};
}
test('impersonation audit requires complete catalogs and denies user and login grants',async()=>{
 const ok=fixture();assert.deepEqual(await inspectCompanyImpersonation(ok.admin,ok.actor,target),{ok:true,usersChecked:5,loginsChecked:1});
 for(const options of [{visibility:0},{grant:true},{missing:true}]){const f=fixture(options);assert.equal((await inspectCompanyImpersonation(f.admin,f.actor,target)).ok,false)}
});
