import {discoveredCompanyIdentity} from './db-scoped-view.js';

// Discover SFTP configuration only through configured company principals.
// Shared tenant rows are deduplicated while preserving eligible company scopes.
export async function discoverScopedSftp(db,operation,args=[]){
 const ids=typeof db.configuredCompanyIds==='function'?db.configuredCompanyIds():null;
 if(!Array.isArray(ids)||!ids.length||ids.length>1000||new Set(ids.map(x=>String(x).toLowerCase())).size!==ids.length)throw new Error('Scoped SFTP discovery requires a complete company inventory.');
 if(!Array.isArray(args)||(operation==='sftpCandidates'&&args.length!==0)||(operation==='sftpCompanyCandidates'&&args.length!==2)||!['sftpCandidates','sftpCompanyCandidates'].includes(operation))throw new Error('Invalid scoped SFTP discovery arguments.');
 const selected=operation==='sftpCandidates'?ids:ids.filter(id=>String(id).toLowerCase()===String(args[0]).toLowerCase());
 if(operation==='sftpCompanyCandidates'&&selected.length!==1)throw new Error('SFTP company is not configured.');
 const result=new Map();
 for(const company of selected){
  const identity=await discoveredCompanyIdentity(db,company),tenant=identity.tenant_id;
  if(typeof tenant!=='string'||(operation==='sftpCompanyCandidates'&&tenant.toLowerCase()!==String(args[1]).toLowerCase()))throw new Error('SFTP tenant does not match the trusted company.');
  const rows=await db.scopedTransaction(identity,q=>q("SELECT id,tenant_id,company_id FROM integration_connections WHERE is_enabled=1 AND transport='SFTP' AND direction IN ('INBOUND','BIDIRECTIONAL') AND tenant_id=? AND (company_id=? OR company_id IS NULL)",[tenant,company]));
  if(!Array.isArray(rows))throw new Error('Invalid scoped SFTP discovery response.');
  for(const row of rows){
   if(typeof row?.id!=='string'||!row.id||typeof row.tenant_id!=='string'||row.tenant_id.toLowerCase()!==tenant.toLowerCase()||(row.company_id!=null&&(typeof row.company_id!=='string'||row.company_id.toLowerCase()!==company.toLowerCase())))throw new Error('Scoped SFTP discovery returned an invalid identity.');
   const key=`${tenant.toLowerCase()}:${row.id.toLowerCase()}`,prior=result.get(key);
   if(prior){if(prior.company_id!==null||row.company_id!=null||prior.scopedCompanyIds.some(id=>id.toLowerCase()===company.toLowerCase()))throw new Error('Duplicate scoped SFTP identity.');prior.scopedCompanyIds.push(company);}
   else result.set(key,{...row,company_id:row.company_id??null,scopedCompanyIds:[company]});
  }
 }
 return [...result.values()];
}
