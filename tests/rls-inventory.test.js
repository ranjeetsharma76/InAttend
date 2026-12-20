import test from 'node:test';
import assert from 'node:assert/strict';
import {assessInventory,inspectRuntimeIsolation} from '../server/modules/attendance/rlsInventory.js';

test('inventory fails closed on missing policies, privileges, and unknown evidence',()=>{
 const result=assessInventory('mssql',{can_alter:0,is_owner:0},[{schema_name:'dbo',table_name:'employees',has_filter:1,has_insert_block:0,has_update_block:null,can_delete:1}]);
 assert.equal(result.complete,false);assert.ok(result.problems.some(p=>p.includes('has_insert_block')));
 assert.ok(result.problems.some(p=>p.includes('delete_allowed_or_unknown')));
 assert.ok(assessInventory('postgres',{is_super:false,bypass_rls:false,can_create:false},[]).problems.length);
 const pg=assessInventory('postgres',{is_super:false,bypass_rls:false,can_create:false},[{schema_name:'public',table_name:'employees',has_filter:true,has_insert_block:true,has_update_block:true,force_rls:false,is_owner:false,can_delete:false}]);
 assert.ok(pg.problems.some(p=>p.includes('force_rls')));
});

test('SQL Server inventory rejects incomplete catalog visibility',async()=>{
 await assert.rejects(inspectRuntimeIsolation(async()=>[{visible:0}],'mssql'),/VIEW DEFINITION/);
 await assert.rejects(inspectRuntimeIsolation(async()=>[],'sqlite'),/requires PostgreSQL or SQL Server/);
});
