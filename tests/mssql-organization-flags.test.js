import test from 'node:test';
import assert from 'node:assert/strict';
import {configureOrganizationFlags} from '../server/mssql-organization-flags.js';

function fixture({legacy=0,settings=[],staged=0}={}) {
  const queries=[];
  const db={
    provider:'mssql',trustedTenantRouting:true,
    configuredCompanyIds:()=>['company'],
    resolveTrustedCompanyTenant:async()=>'organization',
    scopedTransaction:async(identity,work)=>work(async(sql,args)=>{
      queries.push({sql,args,identity});
      if(sql.includes('dbo.tenant_module_flags'))return [{n:legacy}];
      if(sql.includes('company_settings'))return settings;
      if(sql.startsWith('SELECT COUNT'))return [{n:staged}];
      return [];
    })
  };
  return {db,queries};
}

test('organization flags require explicit selection and trusted company routing',async()=>{
  const {db,queries}=fixture();
  assert.equal(await configureOrganizationFlags(db),db);
  for(const options of [{trustedTenantRouting:false},{provider:'sqlite'},{configuredCompanyIds:()=>['a','b']}]){
    await assert.rejects(configureOrganizationFlags({...db,...options},'organization_v1'));
  }
  assert.equal(queries.length,0);
});

test('organization flags reject unresolved legacy data',async()=>{
  for(const options of [{legacy:1},{settings:[{data:'{"features":{}}'}]},{settings:[{data:'invalid'}]}]){
    await assert.rejects(configureOrganizationFlags(fixture(options).db,'organization_v1'));
  }
});

test('scoped flag operations use migration 115 and preserve scope and parameters',async()=>{
  const {db,queries}=fixture();
  const configured=await configureOrganizationFlags(db,'organization_v1');
  const user={company_id:'company',tenant_id:'organization'};
  const args=['MOD_PAYROLL'];
  await configured.scopedTransaction(user,q=>q('SELECT id FROM tenant_module_flags WHERE module_key=?',args));
  assert.deepEqual(queries.at(-1),{identity:user,args,sql:'SELECT id FROM inattend_single_org_module_flags WHERE module_key=?'});
  await assert.rejects(configured.scopedTransaction(user,q=>q('DELETE FROM tenant_module_flags')));
});
