// Matrix COSEC PUSH setevent preview. Mapping is explicit because function-key
// and entry/exit encodings depend on the device configuration and firmware.
export function previewMatrixEvent(event,{offset,entryCode,exitCode,sequenceEpoch}){
 const get=k=>{const v=event[k];if(typeof v!=='string'||!v.trim())throw new Error(`Missing ${k}.`);return v.trim()};
 const serial=get('serial-no').toUpperCase(),type=get('device-type'),seq=get('seq-no'),id=get('evt_id');
 if(!/^[A-Z0-9]{1,12}$/.test(serial)||!['0','1','2','3','5','7'].includes(type)||!/^[1-9]\d{0,5}$/.test(seq)||Number(seq)>500000)throw new Error('Invalid device identity or sequence.');
 if(id!=='101')throw new Error('Only User Allowed event 101 can be previewed as attendance evidence.');
 const user=get('field-1'),directionCode=get('field-3');if(user==='0'||user.length>128)throw new Error('A mapped device user is required.');
 if(!entryCode||!exitCode||entryCode===exitCode)throw new Error('Distinct entry and exit codes must be configured.');
 const direction=directionCode===entryCode?'IN':directionCode===exitCode?'OUT':null;if(!direction)throw new Error('Unrecognized entry/exit code.');
 if(!/^[A-Za-z0-9_-]{1,32}$/.test(sequenceEpoch||''))throw new Error('A sequence epoch is required to distinguish device sequence rollover.');
 if(!/^[+-](?:0\d|1[0-4]):[0-5]\d$/.test(offset||'')||/^[-+]14:(?!00)/.test(offset))throw new Error('A valid UTC offset is required.');
 const num=(key,min,max)=>{const v=get(key);if(!/^\d{1,4}$/.test(v)||Number(v)<min||Number(v)>max)throw new Error(`Invalid ${key}.`);return Number(v)};
 const year=num('date-yyyy',2000,2037),month=num('date-mm',1,12),day=num('date-dd',1,31),hour=num('time-hh',0,23),minute=num('time-mm',0,59),second=num('time-ss',0,59);
 const check=new Date(Date.UTC(year,month-1,day));if(check.getUTCFullYear()!==year||check.getUTCMonth()!==month-1||check.getUTCDate()!==day)throw new Error('Invalid calendar date.');
 const pad=n=>String(n).padStart(2,'0'),local=`${year}-${pad(month)}-${pad(day)}T${pad(hour)}:${pad(minute)}:${pad(second)}${offset}`;
 return {externalId:`matrix-${serial}-${sequenceEpoch}-${seq}`,deviceEmployeeCode:user,occurredAt:new Date(local).toISOString(),direction};
}
