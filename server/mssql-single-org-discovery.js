// Fixed projections for review and disposable testing; not an applied migration.
export const singleOrgDiscoveryOperations=Object.freeze({login:2,session:3,logout:2,roleCompanies:2,reset:2,device:2,recoveryUsername:2,recoveryEmail:2,alertCompanies:1,digestEmail:1,digestWhatsapp:1});
const specs=Object.freeze({
 reset:{params:'@value nvarchar(128), @company nvarchar(64)',query:'SELECT id,company_id,user_id FROM dbo.password_reset_tokens WHERE token_hash=@value AND company_id=@company'},
 device:{params:'@value nvarchar(128), @company nvarchar(64)',query:'SELECT device_id,company_id FROM dbo.device_credentials WHERE token_hash=@value AND company_id=@company'},
 recoveryUsername:{params:'@value nvarchar(190), @company nvarchar(64)',query:"SELECT id,company_id FROM dbo.users WHERE LOWER(username)=@value AND COALESCE(status,'Active')='Active' AND company_id=@company"},
 recoveryEmail:{params:'@value nvarchar(190), @company nvarchar(64)',query:"SELECT TOP (2) u.id,u.company_id FROM dbo.users u JOIN dbo.employee_accounts a ON a.user_id=u.id AND a.company_id=u.company_id JOIN dbo.employees e ON e.id=a.employee_id AND e.company_id=a.company_id WHERE LOWER(e.email)=@value AND COALESCE(u.status,'Active')='Active' AND u.company_id=@company"},
 alertCompanies:{params:'@company nvarchar(64)',query:'SELECT DISTINCT company_id FROM dbo.alert_scheduler_config WHERE (digest_enabled=1 OR device_monitor_enabled=1) AND company_id=@company'},
 digestEmail:{params:'@company nvarchar(64)',query:'SELECT id,company_id FROM dbo.digest_configs WHERE is_enabled=1 AND email_enabled=1 AND company_id=@company'},
 digestWhatsapp:{params:'@company nvarchar(64)',query:'SELECT id,company_id FROM dbo.digest_configs WHERE is_enabled=1 AND whatsapp_enabled=1 AND company_id=@company'}
});
export function singleOrgExtraDiscoveryCandidates(){
 return Object.fromEntries(Object.entries(specs).map(([name,spec])=>{
  const object=`inattend_company_discover_${name}`;
  return [object,`CREATE PROCEDURE dbo.${object} ${spec.params} AS BEGIN SET NOCOUNT ON; IF NOT EXISTS(SELECT 1 FROM dbo.inattend_company_scope_authorized(@company)) THROW 51000,'Invalid company scope',1; ${spec.query}; END`];
 }));
}
