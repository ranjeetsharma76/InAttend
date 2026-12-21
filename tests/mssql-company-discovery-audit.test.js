import test from 'node:test';
import assert from 'node:assert/strict';
import {inspectCompanyDiscoveryProcedures} from '../server/mssql-company-discovery-audit.js';
const names=['login','session','logout','roleCompanies'].map(n=>`inattend_company_discover_${n}`);
const manifest=Object.fromEntries(names.map(n=>[n,'a'.repeat(64)]));
function fixture({tampered=false,extraExecute=false,extraSignature=false}={}){
 const rows=[...names,'other_proc'].map((proc_name,i)=>({schema_name:'dbo',proc_name,owner_id:1,execute_as_id:null,signatures:extraSignature&&i===0?1:0,definition_hash:tampered&&i===0?'b'.repeat(64):'a'.repeat(64)}));
 const admin=async()=>rows;
 const boot=async(_sql,args)=>args.map(object_name=>({object_name,can_execute:names.some(n=>object_name===`[dbo].[${n}]`)||extraExecute?1:0,can_alter:0,can_control:0}));
 return {admin,boot,run:boot};
}
test('discovery audit verifies pinned definitions and rejects extra executable procedures',async()=>{
 const safe=fixture();assert.deepEqual(await inspectCompanyDiscoveryProcedures(safe.admin,safe.boot,manifest,safe.run),{ok:true,proceduresChecked:5});
 const changed=fixture({tampered:true});assert.equal((await inspectCompanyDiscoveryProcedures(changed.admin,changed.boot,manifest,changed.run)).ok,false);
 const extra=fixture({extraExecute:true});assert.equal((await inspectCompanyDiscoveryProcedures(extra.admin,extra.boot,manifest,extra.run)).ok,false);
 const signed=fixture({extraSignature:true});assert.equal((await inspectCompanyDiscoveryProcedures(signed.admin,signed.boot,manifest,signed.run)).ok,false);
 assert.equal((await inspectCompanyDiscoveryProcedures(safe.admin,safe.boot,{},safe.run)).ok,false);
});
