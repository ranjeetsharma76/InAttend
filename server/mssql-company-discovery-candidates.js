import {createHash} from 'node:crypto';

// Review candidates only. These are not migrations or an approved release manifest.
const procedures=Object.freeze({
 login:{params:'@value nvarchar(100), @company nvarchar(64)',query:'SELECT id,company_id FROM dbo.users WHERE username=@value AND company_id=@company'},
 session:{params:'@value nvarchar(128), @cutoff nvarchar(40), @company nvarchar(64)',query:'SELECT u.id,u.company_id FROM dbo.sessions s JOIN dbo.users u ON u.id=s.user_id AND s.company_id=u.company_id WHERE s.token_hash=@value AND s.expires_at>@cutoff AND u.company_id=@company'},
 logout:{params:'@value nvarchar(128), @company nvarchar(64)',query:'SELECT u.id,u.company_id FROM dbo.sessions s JOIN dbo.users u ON u.id=s.user_id AND s.company_id=u.company_id WHERE s.token_hash=@value AND u.company_id=@company'},
 roleCompanies:{params:'@value nvarchar(64), @company nvarchar(64)',query:'SELECT DISTINCT company_id FROM dbo.role_assignments WHERE user_id=@value AND company_id=@company'},
});

export function companyDiscoveryCandidates(){
 return Object.fromEntries(Object.entries(procedures).map(([name,spec])=>{
  const object=`inattend_company_discover_${name}`;
  const sql=`CREATE PROCEDURE dbo.${object} ${spec.params} AS BEGIN SET NOCOUNT ON; IF NOT EXISTS(SELECT 1 FROM dbo.inattend_company_scope_authorized(@company)) THROW 51000,'Invalid company scope',1; ${spec.query}; END`;
  return [object,Object.freeze({sql,sha256:createHash('sha256').update(Buffer.from(sql,'utf16le')).digest('hex')})];
 }));
}
