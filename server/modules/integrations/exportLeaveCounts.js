// Use the captured daily classifications so leave spanning a month boundary
// contributes only its dates in this period. Invalid source data stays unknown.
export function buildPaidLeaveCounts(rows,start,next){
 const dates=new Map(),unknown=new Set();
 for(const row of rows){
  const employee=row.employee_id;
  if(typeof employee!=='string'||!employee)continue;
  if(row.paid===null||row.paid===undefined||![0,1,true,false,'0','1'].includes(row.paid)){unknown.add(employee);continue}
  if(Number(row.paid)===0)continue;
  let snapshot;try{snapshot=JSON.parse(row.calendar_snapshot)}catch{unknown.add(employee);continue}
  if(!Array.isArray(snapshot?.days)||snapshot.days.some(day=>!day||typeof day.date!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(day.date))||snapshot.days.filter(day=>day.classification==='leave').length!==Number(row.leave_days)){
   unknown.add(employee);continue;
  }
  if(!dates.has(employee))dates.set(employee,new Set());
  for(const day of snapshot.days)if(day.classification==='leave'&&day.date>=start&&day.date<next)dates.get(employee).add(day.date);
 }
 return {counts:new Map([...dates].map(([employee,days])=>[employee,days.size])),unknown};
}
