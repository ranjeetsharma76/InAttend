export type BatchResult={
 syncedCount:number;duplicateCount:number;rejectedCount:number;
 synced:{clientEventId:string;id:string}[];
 duplicates:{clientEventId:string;id:string}[];
 rejected:{clientEventId:string;error:string}[];
};

// Only process the original snapshot once, including rejected records. This avoids
// retry loops while allowing later batches to make progress.
export async function syncQueueBatches<T extends {clientEventId:string}>(
 items:T[], send:(batch:T[])=>Promise<BatchResult>, complete:(ids:Set<string>)=>void,
):Promise<BatchResult>{
 const result:BatchResult={syncedCount:0,duplicateCount:0,rejectedCount:0,synced:[],duplicates:[],rejected:[]};
 for(let offset=0;offset<items.length;offset+=30){
  const batch=items.slice(offset,offset+30);
  const response=await send(batch);
  const batchIds=new Set(batch.map(item=>item.clientEventId));
  const done=new Set([...response.synced,...response.duplicates].map(item=>item.clientEventId).filter(id=>batchIds.has(id)));
  if(done.size)complete(done);
  result.syncedCount+=response.syncedCount;
  result.duplicateCount+=response.duplicateCount;
  result.rejectedCount+=response.rejectedCount;
  result.synced.push(...response.synced);
  result.duplicates.push(...response.duplicates);
  result.rejected.push(...response.rejected);
 }
 return result;
}
