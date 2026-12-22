// Local InAttend Demo only. Compare direct application permissions to the release.
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {readFileSync} from 'node:fs'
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
const query = `SET NOCOUNT ON;
IF DB_NAME()<>N'InAttend' OR (SELECT MAX(version) FROM dbo.schema_migrations)<>141 THROW 51000,'Expected InAttend 141',1;
DECLARE @users TABLE(id int NOT NULL PRIMARY KEY);
INSERT @users SELECT principal_id FROM sys.database_principals WHERE name IN ('InAttend_runtime','InAttend_company01','InAttend_bootstrap');
IF (SELECT COUNT(*) FROM @users)<>3 OR EXISTS(SELECT 1 FROM sys.database_role_members WHERE member_principal_id IN (SELECT id FROM @users)) THROW 51000,'Review demo identities or role memberships',1;
IF NOT EXISTS(SELECT 1 FROM sys.triggers WHERE name='inattend_audit_events_immutable' AND parent_id=OBJECT_ID('dbo.audit_events') AND is_disabled=0) THROW 51000,'Audit trigger unavailable',1;
IF (SELECT COUNT(*) FROM sys.procedures WHERE name LIKE 'inattend[_]single[_]identity[_]%')<>6 THROW 51000,'Missing schema 136-141 procedures',1;
IF EXISTS(SELECT 1 FROM sys.database_permissions WHERE grantee_principal_id IN (SELECT id FROM @users)
 AND (state<>'G' OR NOT ((class=0 AND permission_name='CONNECT') OR (class=1 AND OBJECT_SCHEMA_NAME(major_id)='dbo')))) THROW 51000,'Unexpected permission scope',1;
SELECT CONCAT(USER_NAME(grantee_principal_id),'|',permission_name,'|',OBJECT_NAME(major_id),'|',COL_NAME(major_id,minor_id))
FROM sys.database_permissions WHERE class=1 AND grantee_principal_id IN (SELECT id FROM @users);`
const actual=execFileSync('sqlcmd.exe',['-S','localhost','-E','-C','-x','-b','-d','InAttend','-W','-h','-1','-Q',query],{encoding:'utf8'}).trim().split(/\r?\n/).filter(Boolean)
assert.deepEqual(actual.sort(),[...expected].sort())
console.log(actual.length,'direct object and column grants match across three demo principals')
