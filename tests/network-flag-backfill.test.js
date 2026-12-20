import test from 'node:test';
import assert from 'node:assert/strict';
import {backfillNetworkModuleFlags} from '../server/modules/flags/networkFlagBackfill.js';
import {normalizeFlag} from '../server/modules/flags/sqliteFlagBackfill.js';

test('network backfill requires maintenance and blocks unverified PostgreSQL writes',async()=>{
 const db={provider:'mssql',transaction:async()=>{throw Error('unexpected transaction')}};
 await assert.rejects(backfillNetworkModuleFlags(db,{apply:true}),/maintenance window/);
 await assert.rejects(backfillNetworkModuleFlags({...db,provider:'postgres'},{apply:true,maintenanceConfirmed:true}),/PostgreSQL writes remain disabled/);
 await assert.rejects(backfillNetworkModuleFlags({...db,provider:'sqlite'}),/requires PostgreSQL or SQL Server/);
});

test('network planning locks sources before reading and normalizes driver dates',async()=>{
 const seen=[];
 const db={provider:'mssql',transaction:fn=>fn(async (sql,args)=>{seen.push(sql);if(sql==='EXEC dbo.inattend_lock_flag_tables ?')return [{locked_tables:args[0]?8:6}];if(sql.includes('SCHEMA_NAME()'))return [{default_schema:'dbo'}];if(sql.includes('FROM sys.tables'))return ['tenant_module_flags','tenant_module_flags_v2'].flatMap(table_name=>[{table_name,column_name:'effective_from',type_name:'nvarchar',max_length:20},{table_name,column_name:'updated_at',type_name:'nvarchar',max_length:80}]);if(sql.includes('FROM companies')&&!sql.includes('WITH'))return [{id:'company'}];if(sql.includes('FROM inattend_company_tenants m')||sql==='EXEC dbo.inattend_fm_read_memberships')return [{company_id:'company',tenant_id:'tenant'}];return []})};
 const result=await backfillNetworkModuleFlags(db,{maintenanceConfirmed:true});
 assert.deepEqual(result,{sourceRows:0,alreadyCopied:0,toCopy:0,applied:0});
 assert.equal(seen[0],'EXEC dbo.inattend_lock_flag_tables ?');
 assert.ok(seen.findIndex(sql=>sql.includes('FROM tenant_module_flags ORDER'))>0);
 const normalized=normalizeFlag({id:'id',tenant_id:'company',company_id:null,module_key:'MOD_LEAVE',mode_code:null,effective_from:'2026-12-01',disabled_reason:null,updated_by:null,updated_at:'2026-12-01T04:05:06.000Z',is_entitled:true,is_enabled:false,row_version:1},'tenant');
 assert.equal(normalized.effective_from,'2026-12-01');assert.equal(normalized.updated_at,'2026-12-01T04:05:06.000Z');assert.equal(normalized.is_entitled,1);
});
