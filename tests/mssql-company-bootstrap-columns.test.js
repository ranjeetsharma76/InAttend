import test from 'node:test';
import assert from 'node:assert/strict';
import {inspectBootstrapColumns} from '../server/mssql-company-bootstrap-columns.js';

const tables=[{schema_name:'dbo',table_name:'employees'},{schema_name:'dbo',table_name:'inattend_database_identity'}];
const columns=[{...tables[0],column_name:'name'},{...tables[1],column_name:'company_id'}];
const admin=async()=>columns;
const boot=(bad=false)=>async(_sql,args)=>Array.from({length:args.length/2},(_,i)=>({object_name:args[i*2],column_name:args[i*2+1],can_select:args[i*2].includes('identity')?1:(bad?1:0)}));
test('bootstrap column audit requires complete metadata and rejects extra or unknown access',async()=>{
 assert.deepEqual(await inspectBootstrapColumns(admin,boot(),tables),{ok:true,columnsChecked:2});
 assert.equal((await inspectBootstrapColumns(admin,boot(true),tables)).ok,false);
 assert.equal((await inspectBootstrapColumns(async()=>[columns[0]],boot(),tables)).ok,false);
 assert.equal((await inspectBootstrapColumns(admin,async()=>[],tables)).ok,false);
 assert.equal((await inspectBootstrapColumns(async()=>[...columns,columns[0]],boot(),tables)).ok,false);
});
