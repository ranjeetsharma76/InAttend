import test from 'node:test';
import assert from 'node:assert/strict';
import {createLocalP0Adapter} from '../scripts/lib/mssql-p0-local-adapter.mjs';

const facts={dataFileProbe:{knownPath:'C:\\data\\model.mdf',candidatePath:'C:\\data\\fixture.mdf'},logFileProbe:{knownPath:'C:\\data\\model.ldf',candidatePath:'C:\\data\\fixture.ldf'}};
test('local adapter stops before creation when filesystem visibility is denied',async()=>{
 let executed=0;const adapter=createLocalP0Adapter({collect:async()=>facts,execute:async()=>{executed++},statPath:async()=>{throw Object.assign(new Error('denied'),{code:'EPERM'})}});
 await assert.rejects(adapter.preflight({},{}),/denied/);assert.equal(executed,0);
});
test('local adapter accepts only calibrated known-file and absent-candidate probes',async()=>{
 const statPath=async path=>{if(path.includes('fixture.'))throw Object.assign(new Error('missing'),{code:'ENOENT'});return {isFile:()=>path.includes('model.'),isDirectory:()=>!path.includes('model.')}};
 const adapter=createLocalP0Adapter({collect:async()=>facts,statPath});assert.equal(await adapter.preflight({},{}),facts);
 const collision=createLocalP0Adapter({collect:async()=>facts,statPath:async path=>({isFile:()=>path.includes('.'),isDirectory:()=>!path.includes('.')})});
 await assert.rejects(collision.preflight({},{}),/candidate file collision/);
});
