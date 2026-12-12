// Summarize evidence within an explicitly supplied UTC interval. No policy outcome is inferred.
export function summarizePunches(punches) {
  const sorted = [...punches].sort((a,b) => a.occurred_at.localeCompare(b.occurred_at) || a.id.localeCompare(b.id));
  let open = null, workedMinutes = 0;
  const exceptions = [];
  for (const punch of sorted) {
    if (punch.direction === 'IN') {
      if (open) exceptions.push('Consecutive IN punches');
      else open = punch;
    } else if (punch.direction === 'OUT') {
      if (!open) exceptions.push('OUT without IN');
      else {
        workedMinutes += (Date.parse(punch.occurred_at) - Date.parse(open.occurred_at)) / 60000;
        open = null;
      }
    } else throw new Error('Invalid punch direction.');
  }
  if (open) exceptions.push('Missing OUT punch');
  return {workedMinutes: Math.floor(workedMinutes), punchCount: sorted.length, exceptions};
}

// Preview one explicitly supplied shift and capture window; it does not assign shifts or apply policies.
export function previewShift({shiftStartUtc,shiftEndUtc,captureStartUtc,captureEndUtc,punches}) {
  const values=[shiftStartUtc,shiftEndUtc,captureStartUtc,captureEndUtc];
  if(values.some(x=>typeof x!=='string'||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(x)||!Number.isFinite(Date.parse(x))))throw new Error('Use UTC timestamps.');
  const [start,end,captureStart,captureEnd]=values.map(Date.parse);
  if(end<=start||end-start>86400000||captureStart>start||captureEnd<end||captureEnd-captureStart>172800000)throw new Error('Invalid shift or capture window.');
  if(!Array.isArray(punches)||punches.some(p=>Date.parse(p.occurred_at)<captureStart||Date.parse(p.occurred_at)>=captureEnd||!Number.isFinite(Date.parse(p.occurred_at))))throw new Error('Punch outside capture window.');
  const sorted=[...punches].sort((a,b)=>a.occurred_at.localeCompare(b.occurred_at)||a.id.localeCompare(b.id));
  const paired=summarizePunches(sorted),first=sorted.find(p=>p.direction==='IN'),last=[...sorted].reverse().find(p=>p.direction==='OUT');
  const lateMinutes=first?Math.max(0,Math.floor((Date.parse(first.occurred_at)-start)/60000)):null;
  return {shiftStartUtc,shiftEndUtc,captureStartUtc,captureEndUtc,...paired,lateMinutes,earlyMinutes:last?Math.max(0,Math.floor((end-Date.parse(last.occurred_at))/60000)):null,arrivalOutcome:first?(Date.parse(first.occurred_at)>start?'Late':'On time'):'No IN evidence'};
}
