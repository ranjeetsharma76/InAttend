// Read-only source inventory. Effective SQL permissions require a separate live audit.
import {SINGLE_ORG_UNSCOPED_LEGACY_CLEANUP} from '../server/mssql-single-org-legacy-cleanup.js';
import {classifyGrantCoverageReferences} from './lib/mssql-single-org-grant-coverage.mjs';
const rows=SINGLE_ORG_UNSCOPED_LEGACY_CLEANUP.map(object_name=>({schema_name:'dbo',object_name,object_type:'P'}));
console.log(JSON.stringify({procedures:await classifyGrantCoverageReferences(rows),releaseApproved:false}));
