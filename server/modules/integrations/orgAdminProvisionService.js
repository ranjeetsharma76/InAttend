const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const invalid=()=>new Error('Invalid organization administrator provisioning request.');

// The operator connection and the SQL logins must be provisioned separately.
// This service never accepts an HTTP caller as proof of operator authority.
export function createOrgAdminProvisionService({transaction}){
 if(typeof transaction!=='function')throw invalid();
 const validate=x=>{
  if(!uuid.test(x?.tenant||'')||!uuid.test(x?.company||'')||!uuid.test(x?.user||'')||typeof x?.principal!=='string'||!x.principal.trim()||x.principal.length>128||!Buffer.isBuffer(x.sid)||!x.sid.length||x.sid.length>85||typeof x.reason!=='string'||!x.reason.trim()||x.reason.length>400)throw invalid();
 };
 const provision=async(q,x)=>{
  const created=await q('EXEC dbo.inattend_provision_org_admin ?,?,?,?,?,?,?',[x.principal,x.tenant,x.company,x.user,1,0,x.reason.trim()]);
  if(Number(created?.[0]?.rowVersion)!==1)throw invalid();
  const bound=await q('DECLARE @sid VARBINARY(85)=CONVERT(VARBINARY(85),?); EXEC dbo.inattend_bind_org_admin_sid ?,@sid,NULL,?,?',[x.sid,x.principal,1,x.reason.trim()]);
  if(Number(bound?.[0]?.rowVersion)!==2)throw invalid();
  return 2;
 };
 const oldIdentity=x=>{
  if(typeof x.oldPrincipal!=='string'||!/^[-A-Za-z0-9_]{1,128}$/.test(x.oldPrincipal)||x.oldPrincipal.toLowerCase()===x.principal.toLowerCase()||!Number.isSafeInteger(x.oldVersion)||x.oldVersion<1)throw invalid();
 };
 const revoke=async(q,x)=>{
  const rows=await q('EXEC dbo.inattend_provision_org_admin ?,?,?,?,?,?,?',[x.oldPrincipal,x.tenant,x.company,x.user,0,x.oldVersion,x.reason.trim()]);
  if(Number(rows?.[0]?.rowVersion)!==x.oldVersion+1)throw invalid();
 };
 return {
  create:async x=>{validate(x);return transaction(q=>provision(q,x))},
  rotate:async x=>{
   validate(x);
   oldIdentity(x);
   return transaction(async q=>{
    const version=await provision(q,x);
    await revoke(q,x);
    return {newVersion:version,oldVersion:x.oldVersion+1};
   });
  },
  // Requires a separately governed operator with ALTER ANY LOGIN.
  // The same SQL transaction holds the membership locks through disablement.
  rotateAndDisable:async x=>{
   validate(x);oldIdentity(x);
   return transaction(async q=>{
    const version=await provision(q,x);await revoke(q,x);
    await q(`ALTER LOGIN [${x.oldPrincipal}] DISABLE`,[]);
    return {newVersion:version,oldVersion:x.oldVersion+1};
   });
  },
  revokeAndDisable:async x=>{
   if(!uuid.test(x?.tenant||'')||!uuid.test(x?.company||'')||!uuid.test(x?.user||'')||typeof x?.reason!=='string'||!x.reason.trim()||x.reason.length>400)throw invalid();
   oldIdentity({...x,principal:''});
   return transaction(async q=>{await revoke(q,x);await q(`ALTER LOGIN [${x.oldPrincipal}] DISABLE`,[]);return {oldVersion:x.oldVersion+1}});
  }
 };
}
