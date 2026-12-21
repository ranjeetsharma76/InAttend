import test from 'node:test';
import assert from 'node:assert/strict';
import {inspectCompanyDiscoveryDependencies} from '../server/mssql-company-discovery-dependencies.js';
const mapping={login:['inattend_company_scope_authorized','users'],session:['inattend_company_scope_authorized','sessions','users'],logout:['inattend_company_scope_authorized','sessions','users'],roleCompanies:['inattend_company_scope_authorized','role_assignments']};
const rows=Object.entries(mapping).flatMap(([name,refs])=>refs.map((ref,i)=>({proc_name:`inattend_company_discover_${name}`,referenced_server_name:null,referenced_database_name:null,referenced_schema_name:'dbo',referenced_entity_name:ref,referenced_id:i+1,is_ambiguous:0,is_caller_dependent:0})));
test('discovery dependencies require exact local resolved references',async()=>{
 assert.equal((await inspectCompanyDiscoveryDependencies(async()=>rows)).ok,true);
 assert.equal((await inspectCompanyDiscoveryDependencies(async()=>rows.slice(1))).ok,false);
 assert.equal((await inspectCompanyDiscoveryDependencies(async()=>rows.map((r,i)=>i? r:{...r,referenced_database_name:'elsewhere'}))).ok,false);
 assert.equal((await inspectCompanyDiscoveryDependencies(async()=>rows.map((r,i)=>i? r:{...r,referenced_id:null}))).ok,false);
});
