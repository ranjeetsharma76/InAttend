import test from 'node:test';
import assert from 'node:assert/strict';
import {readMssqlStartupState} from '../server/mssql-startup-state.js';

function fixture(changes={}){
 let closed=0;const row={user_count:1,active_system_admin_count:1,has_companies:1,has_tenants:1,has_setup_lock:0,enabled_rls_policies:0,expected_triggers:5,healthy_triggers:5,has_view_definition:1,...changes};
 const db={provider:'mssql',bootstrapIsSeparate:true,bootstrapSetupState:async()=>[row],close:async()=>{closed++}};
 return {db,closed:()=>closed};
}
test('SQL Server startup retains admin and recovery checks and closes pools on failures',async()=>{
 const good=fixture();assert.equal((await readMssqlStartupState(good.db,{production:true,setupKey:''})).userCount,1);assert.equal(good.closed(),0);
 const noAdmin=fixture({active_system_admin_count:0});await assert.rejects(readMssqlStartupState(noAdmin.db,{production:true,setupKey:''}),/active company-wide/);assert.equal(noAdmin.closed(),1);
 const recovery=fixture({user_count:0,active_system_admin_count:0});await assert.rejects(readMssqlStartupState(recovery.db,{production:true,setupKey:'x'.repeat(32)}),/administrator recovery/);assert.equal(recovery.closed(),1);
 const invalid=fixture({has_view_definition:0});await assert.rejects(readMssqlStartupState(invalid.db,{production:true,setupKey:''}),/catalog visibility/);assert.equal(invalid.closed(),1);
});
