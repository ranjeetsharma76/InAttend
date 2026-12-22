// Local InAttend Demo only. Compare direct application permissions to the release.
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {readFileSync} from 'node:fs'
import {buildSingleIdentityGrantPlan} from '../../server/setup-mssql-single-identity.js'
const single=process.argv.includes('--single-login')
const read=statement=>execFileSync('sqlcmd.exe',['-S','localhost','-E','-C','-x','-b','-d','InAttend','-W','-h','-1','-Q',statement],{encoding:'utf8'}).trim().split(/\r?\n/).filter(Boolean)
const expected=new Set()
const sql=readFileSync(new URL('./demo-grants.sql',import.meta.url),'utf8')
for(const line of sql.split(/\r?\n/)){
  if(!line.trim()||line.startsWith('--'))continue
  const m=line.match(/^GRANT (SELECT|INSERT|UPDATE|EXECUTE) ON OBJECT::dbo\.\[(\w+)\](?:\(([\w,[\]]+)\))? TO \[(InAttend_(?:runtime|bootstrap|company01))\];$/)
  assert.ok(m,'Review unrecognized grant syntax')
  const [,permission,object,columns,user]=m
  for(const column of (columns||'').replace(/[[\]]/g,'').split(',')){
    expected.add([user,permission,object,column].join('|'))
  }
}
if(single){
  expected.clear()
  const objects=new Set(read("SET NOCOUNT ON; SELECT name FROM sys.objects WHERE schema_id=SCHEMA_ID('dbo')"))
  for(const entry of buildSingleIdentityGrantPlan()){
    const [permission,object]=entry.split(':dbo.')
    if(objects.has(object))expected.add(['InAttend_app',permission,object,''].join('|'))
  }
}
const query = `SET NOCOUNT ON;
IF DB_NAME()<>N'InAttend' OR (SELECT MAX(version) FROM dbo.schema_migrations)<>141 THROW 51000,'Expected InAttend 141',1;
DECLARE @users TABLE(id int NOT NULL PRIMARY KEY);
INSERT @users SELECT principal_id FROM sys.database_principals WHERE name IN (${single?"'InAttend_app'":"'InAttend_runtime','InAttend_company01','InAttend_bootstrap'"});
IF (SELECT COUNT(*) FROM @users)<>${single?1:3} OR EXISTS(SELECT 1 FROM sys.database_role_members WHERE member_principal_id IN (SELECT id FROM @users)) THROW 51000,'Review demo identities or role memberships',1;
IF NOT EXISTS(SELECT 1 FROM sys.triggers WHERE name='inattend_audit_events_immutable' AND parent_id=OBJECT_ID('dbo.audit_events') AND is_disabled=0) THROW 51000,'Audit trigger unavailable',1;
IF (SELECT COUNT(*) FROM sys.procedures WHERE name LIKE 'inattend[_]single[_]identity[_]%' AND name<>'inattend_single_identity_cleanup')<>6 THROW 51000,'Missing schema 136-141 procedures',1;
${single?"IF OBJECT_ID(N'dbo.inattend_single_identity_cleanup',N'P') IS NULL THROW 51000,'Missing shared cleanup',1;":''}
IF EXISTS(SELECT 1 FROM sys.database_permissions WHERE grantee_principal_id IN (SELECT id FROM @users)
 AND (state<>'G' OR NOT ((class=0 AND permission_name='CONNECT') OR (class=1 AND OBJECT_SCHEMA_NAME(major_id)='dbo')))) THROW 51000,'Unexpected permission scope',1;
SELECT CONCAT(USER_NAME(grantee_principal_id),'|',permission_name,'|',OBJECT_NAME(major_id),'|',COL_NAME(major_id,minor_id))
FROM sys.database_permissions WHERE class=1 AND grantee_principal_id IN (SELECT id FROM @users);`
const actual=read(query)
assert.deepEqual(actual.sort(),[...expected].sort())
console.log(actual.length,'direct object and column grants match',single?'one demo login':'three demo principals')
