const checkScope=(row,company)=>row&&String(row.company_id||'').toLowerCase()===String(company||'').toLowerCase();

export async function touchCompanyConnection(q,{tenant,company,id,kind,now}){
 return q('EXEC dbo.inattend_company_connection_touch ?,?,?,?,?',[tenant,company,id,kind,now]);
}

export async function findDuplicateSyncRun(q,{tenant,company,checksum}){
 const rows=await q('EXEC dbo.inattend_company_sync_dup_check ?,?,?',[tenant,company,checksum]);
 if(!Array.isArray(rows)||rows.some(r=>!checkScope(r,company)))throw new Error('Invalid duplicate sync run result.');
 return rows;
}

export async function startCompanySyncRun(q,{tenant,company,id,connectionId,transport,remoteFilename,pgpEncrypted,fileSizeBytes,datasetType,importMode,sourceSystem,sourceFilename,checksum,dateFormat,auditNote,actor,now}){
 return q('EXEC dbo.inattend_company_sync_run_start ?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?',[
  tenant,company,id,connectionId||null,transport,remoteFilename||null,pgpEncrypted?1:0,
  fileSizeBytes==null?null:Number(fileSizeBytes),datasetType,importMode,sourceSystem,sourceFilename||null,
  checksum,dateFormat,auditNote||'',actor,now,
 ]);
}

export async function finishCompanySyncRun(q,{tenant,company,id,totalRows,createdCount,updatedCount,skippedCount,dlqCount,now}){
 return q('EXEC dbo.inattend_company_sync_run_finish ?,?,?,?,?,?,?,?,?',[
  tenant,company,id,Number(totalRows||0),Number(createdCount||0),Number(updatedCount||0),Number(skippedCount||0),Number(dlqCount||0),now,
 ]);
}

export async function insertCompanyDlqRow(q,{tenant,company,id,syncRunId,rowNumber,errorCode,errorMessage,identifier,rawRowJson,now}){
 return q('EXEC dbo.inattend_company_dlq_insert ?,?,?,?,?,?,?,?,?,?',[
  tenant,company,id,syncRunId,Number(rowNumber),errorCode,String(errorMessage||'').slice(0,500),identifier?String(identifier).slice(0,190):null,rawRowJson||'{}',now,
 ]);
}

export async function getCompanySealedDraft(q,{tenant,company,periodKey}){
 const rows=await q('EXEC dbo.inattend_company_sealed_draft_get ?,?,?',[tenant,company,periodKey]);
 if(!Array.isArray(rows)||rows.some(r=>!checkScope(r,company)))throw new Error('Invalid sealed draft result.');
 return rows;
}

export async function listCompanySealedSnapshots(q,{tenant,company,draftId}){
 const rows=await q('EXEC dbo.inattend_company_sealed_snapshots_list ?,?,?',[tenant,company,draftId]);
 if(!Array.isArray(rows)||rows.some(r=>!checkScope(r,company)))throw new Error('Invalid sealed snapshot list result.');
 return rows;
}

export async function getCompanyEvidenceSnapshot(q,{tenant,company,id}){
 const rows=await q('EXEC dbo.inattend_company_evidence_snapshot_get ?,?,?',[tenant,company,id]);
 if(!Array.isArray(rows)||rows.some(r=>!checkScope(r,company)))throw new Error('Invalid evidence snapshot result.');
 return rows;
}
