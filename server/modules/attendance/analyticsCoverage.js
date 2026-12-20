export function computeWorkingDayCoverage(dailyBuckets,employeeIds,weeklyOffs,holidays,isEligible=()=>true){
 let expected=0,present=0;
 for(const bucket of dailyBuckets){if(holidays.has(bucket.date))continue;const dow=new Date(bucket.date+'T12:00:00Z').getUTCDay();for(const id of employeeIds){if(!isEligible(id,bucket.date)||(weeklyOffs[id]?.[bucket.date]||[]).includes(dow)||bucket.onLeaveSet.has(id))continue;expected++;if(bucket.presentSet.has(id))present++;}}
 return {expectedEmployeeDays:expected,presentEmployeeDays:present,percentage:expected?Math.min(100,Math.round(present/expected*1000)/10):0};
}
