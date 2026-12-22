// Loan recovery starts in a month. Other requests refer to a specific day.
export function approvalDate(value?:string|null):string{
  const period=/^\d{4}-\d{2}$/.test(value||'');
  const key=period?value+'-01':value?.slice(0,10);
  if(!key||!/^\d{4}-\d{2}-\d{2}$/.test(key))return '—';
  const date=new Date(key+'T00:00:00Z');
  if(!Number.isFinite(date.getTime())||date.toISOString().slice(0,10)!==key)return '—';
  return new Intl.DateTimeFormat('en-IN',{timeZone:'UTC',month:'short',...(period?{year:'numeric' as const}:{day:'numeric' as const})}).format(date);
}
