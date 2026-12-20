import {openDatabase} from '../server/database.js';
import {inspectTenantDataReadiness,isStrictAssessmentBlocked} from '../server/modules/attendance/tenantDataReadiness.js';
import {readMssqlTenantReadiness,validateTenantReadinessProcRow} from '../server/modules/attendance/tenantReadinessProc.js';

const provider=process.env.DB_PROVIDER, url=process.env.INATTEND_TENANT_AUDIT_DATABASE_URL;
const strict=process.argv.includes('--strict');
const viaProc=process.argv.includes('--via-proc');
if(!['postgres','mssql'].includes(provider)||!url){
  console.error('Set DB_PROVIDER and INATTEND_TENANT_AUDIT_DATABASE_URL to a read-only audit identity.');
  process.exitCode=1;
}else if(viaProc){
  try{
    const db=await openDatabase({provider,url,schemaMode:'verify'});
    try{
      const call=provider==='mssql'?'EXEC dbo.inattend_audit_tenant_readiness':'SELECT * FROM public.inattend_audit_tenant_readiness()';
      const row=provider==='mssql'?await readMssqlTenantReadiness(db.query):validateTenantReadinessProcRow(await db.query(call));
      const dataBlockers=[];
      for(const key of ['unassigned_companies','inactive_tenant_companies','legacy_shared_flags','shared_code_mappings','shared_integrations','shared_flag_audits']){
        if(Number(row[key])>0)dataBlockers.push(`${key}=${row[key]}`);
      }
      const schemaBlockers=[];
      if(row.fk_tmf_tenant_target!=='inattend_tenants'){
        schemaBlockers.push(`fk_tmf_tenant_target=${row.fk_tmf_tenant_target||'NONE'} (expected inattend_tenants)`);
      }
      const report={provider,viaProc:true,summary:row,dataBlockers,schemaBlockers,notChecked:['Live cutover/rollback rehearsal not checked by read-only proc.','Aggregate visibility and policy stability during the audit are not independently attested.']};
      console.log(JSON.stringify(report,null,2));
      if(strict&&(dataBlockers.length||schemaBlockers.length||report.notChecked.length)){
        console.error(`Tenant readiness proc audit blocked: ${dataBlockers.length} data blocker(s), ${schemaBlockers.length} schema blocker(s), ${report.notChecked.length} unchecked item(s).`);
        process.exitCode=2;
      }
    }finally{await db.close()}
  }catch(error){console.error(`Tenant readiness proc audit failed: ${error.message}`);process.exitCode=1}
}else{
  try{
    const db=await openDatabase({provider,url,schemaMode:'verify'});
    try{
      const report=await inspectTenantDataReadiness(db.query,{provider});
      console.log(JSON.stringify(report,null,2));
      if(strict&&isStrictAssessmentBlocked(report)){
        console.error(`Tenant reconciliation blocked: ${report.dataBlockers.length} data blocker(s), ${report.schemaBlockers.length} schema blocker(s), ${report.notChecked.length} unchecked item(s).`);
        process.exitCode=2;
      }
    }finally{await db.close()}
  }catch(error){console.error(`Tenant data assessment failed: ${error.message}`);process.exitCode=1}
}
