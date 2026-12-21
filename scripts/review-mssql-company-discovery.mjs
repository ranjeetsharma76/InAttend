// Prints review candidates only. It neither connects to SQL Server nor approves them.
import {createHash} from 'node:crypto';
import {companyDiscoveryCandidates} from '../server/mssql-company-discovery-candidates.js';
import {guardBatches} from '../server/modules/attendance/crossEngineGuards.js';

const scope=guardBatches('mssql',71).find(sql=>/^CREATE FUNCTION dbo\.inattend_company_scope_authorized\(/i.test(sql));
if(!scope)throw new Error('Scope-function source is unavailable.');
const output={status:'UNAPPROVED_REVIEW_CANDIDATE',deferred0068:true,procedures:companyDiscoveryCandidates(),
 scopeFunction:{sql:scope,sha256:createHash('sha256').update(Buffer.from(scope,'utf16le')).digest('hex')}};
console.log(JSON.stringify(output,null,2));
