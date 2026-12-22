import test from 'node:test';
import assert from 'node:assert/strict';
import {reviewSingleIdentityGrants} from '../scripts/lib/mssql-single-identity-grant-review.mjs';

test('grant review detects unexpected privileges, missing grants and role membership',()=>{
 const sample={plan:['SELECT:dbo.items','EXECUTE:dbo.operation','UPDATE:dbo.absent'],objects:[{schema_name:'dbo',object_name:'items'},{schema_name:'dbo',object_name:'operation'}],roles:[],directGrants:[{class_desc:'DATABASE',permission_name:'CONNECT',state:'G'},{class_desc:'OBJECT_OR_COLUMN',permission_name:'SELECT',state:'G',schema_name:'dbo',object_name:'items',column_name:null},{class_desc:'OBJECT_OR_COLUMN',permission_name:'EXECUTE',state:'G',schema_name:'dbo',object_name:'operation',column_name:null}]};
 assert.deepEqual(reviewSingleIdentityGrants(sample),{objects:2,directGrants:2,databaseRoleMemberships:0});
 assert.throws(()=>reviewSingleIdentityGrants({...sample,roles:[{role_name:'db_owner'}]}),/role memberships/);
 assert.throws(()=>reviewSingleIdentityGrants({...sample,directGrants:sample.directGrants.slice(0,-1)}),/missing grants/);
 assert.throws(()=>reviewSingleIdentityGrants({...sample,directGrants:[...sample.directGrants,{class_desc:'OBJECT_OR_COLUMN',permission_name:'DELETE',state:'G',schema_name:'dbo',object_name:'items'}]}),/unexpected grants/);
 assert.throws(()=>reviewSingleIdentityGrants({...sample,directGrants:[...sample.directGrants,{class_desc:'DATABASE',permission_name:'ALTER',state:'W'}]}),/unexpected grants/);
});
