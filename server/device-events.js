import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { tokenHash } from './security.js';
import {previewMatrixEvent} from './domain/matrix-cosec.js';
import {sealedPeriodForPunch} from './sealed-time.js';

const fail=(message,status)=>Object.assign(new Error(message),{status});
const text=(min,max)=>z.string().trim().min(min).max(max);
const eventSchema=z.object({externalId:text(1,128),employeeId:z.string().uuid().optional(),deviceEmployeeCode:text(1,128).optional(),occurredAt:z.string().datetime({offset:true}),direction:z.enum(['IN','OUT'])}).refine(x=>Boolean(x.employeeId)!==Boolean(x.deviceEmployeeCode),'Provide exactly one employee identifier.');
const sealedPeriod=sealedPeriodForPunch;

// Insert or update the single log row for (device, externalId). Rows without an externalId are always new.
async function logEvent(q,cred,fields){
  const now=new Date().toISOString();
  if(fields.external_id){
    const rows=await q('SELECT id,status FROM device_event_log WHERE device_id=? AND external_id=?',[cred.device_id,fields.external_id]);
    if(rows.length){
      const keys=Object.keys(fields).filter(k=>k!=='external_id');
      await q(`UPDATE device_event_log SET last_seen_at=?${keys.map(k=>`,${k}=?`).join('')} WHERE id=?`,[now,...keys.map(k=>fields[k]),rows[0].id]);
      return rows[0].id;
    }
  }
  const id=randomUUID(),cols=Object.keys(fields);
  await q(`INSERT INTO device_event_log(id,company_id,device_id,received_at,last_seen_at${cols.map(c=>','+c).join('')}) VALUES(?,?,?,?,?${cols.map(()=>',?').join('')})`,[id,cred.company_id,cred.device_id,now,now,...cols.map(c=>fields[c])]);
  return id;
}
async function createPunch(q,cred,{employeeId,occurredAt,direction,externalId},audit){
  const id=randomUUID(),now=new Date().toISOString();
  await q('INSERT INTO punches(id,company_id,employee_id,occurred_at,direction,source,created_at) VALUES(?,?,?,?,?,?,?)',[id,cred.company_id,employeeId,occurredAt,direction,'Device',now]);
  await q('INSERT INTO device_events(id,company_id,device_id,external_id,employee_id,occurred_at,direction,punch_id) VALUES(?,?,?,?,?,?,?,?)',[randomUUID(),cred.company_id,cred.device_id,externalId,employeeId,occurredAt,direction,id]);
  await audit(q,{id:cred.device_id,company_id:cred.company_id},'device.punch_received',id);
  return id;
}

export function registerDeviceEvents(app,{db,auth,can,wrap,audit}){
  app.post('/api/devices/matrix/preview',auth,can('devices.manage'),wrap(async(req,res)=>{
    const d=z.object({event:z.record(z.string(),z.string()),offset:z.string(),entryCode:z.string(),exitCode:z.string(),sequenceEpoch:z.string()}).parse(req.body);
    try{res.json({event:previewMatrixEvent(d.event,d),note:'Preview only; no event or punch has been recorded.'})}catch(e){throw fail(e.message,400)}
  }));
  // This records a gateway check-in only; it does not prove a biometric reader is connected.
  app.post('/api/device-heartbeat',wrap(async(req,res)=>{
    const bearer=(req.get('authorization')||'').match(/^Bearer ([A-Za-z0-9_-]+)$/);
    if(!bearer)return res.status(401).json({error:'Device authentication required.'});
    const creds=await db.query('SELECT device_id,company_id FROM device_credentials WHERE token_hash=?',[tokenHash(bearer[1])]);
    if(!creds.length)return res.status(401).json({error:'Invalid device credential.'});
    const {device_id,company_id}=creds[0],receivedAt=new Date().toISOString();
    await db.transaction(async q=>{await q('UPDATE devices SET name=name WHERE id=? AND company_id=?',[device_id,company_id]);const existing=await q('SELECT device_id FROM device_heartbeats WHERE device_id=? AND company_id=?',[device_id,company_id]);if(existing.length)await q('UPDATE device_heartbeats SET received_at=? WHERE device_id=? AND company_id=?',[receivedAt,device_id,company_id]);else await q('INSERT INTO device_heartbeats(device_id,company_id,received_at) VALUES(?,?,?)',[device_id,company_id,receivedAt])});
    res.json({receivedAt});
  }));
  // Gateway ingestion. Responses: 201 new punch, 200 identical replay, 202 held (no mapping yet; stored durably),
  // 400 invalid, 404 employee not in this company, 409 identifier reused with different data.
  app.post('/api/device-events',wrap(async(req,res)=>{
    const bearer=(req.get('authorization')||'').match(/^Bearer ([A-Za-z0-9_-]+)$/);
    if(!bearer)return res.status(401).json({error:'Device authentication required.'});
    const creds=await db.query('SELECT device_id,company_id FROM device_credentials WHERE token_hash=?',[tokenHash(bearer[1])]);
    if(!creds.length)return res.status(401).json({error:'Invalid device credential.'});
    const cred=creds[0],raw=req.body||{};
    const parsed=eventSchema.safeParse(raw);
    const externalId=typeof raw.externalId==='string'&&raw.externalId.length<=128?raw.externalId:null;
    if(!parsed.success){
      const reason=parsed.error.issues[0]?.message||'Invalid event.';
      await db.transaction(q=>logEvent(q,cred,{external_id:externalId,status:'rejected',reason:`Invalid event: ${reason}`.slice(0,500)}));
      return res.status(400).json({error:reason});
    }
    const data=parsed.data,occurredAt=new Date(data.occurredAt).toISOString();
    if(Date.parse(occurredAt)>Date.now()+60000){
      await db.transaction(q=>logEvent(q,cred,{external_id:data.externalId,occurred_at:occurredAt,direction:data.direction,device_employee_code:data.deviceEmployeeCode||null,status:'rejected',reason:'Punch time is in the future.'}));
      return res.status(400).json({error:'Punch time cannot be in the future.'});
    }
    const result=await db.transaction(async q=>{
      const existing=await q('SELECT employee_id,occurred_at,direction,punch_id FROM device_events WHERE device_id=? AND external_id=?',[cred.device_id,data.externalId]);
      let employeeId=data.employeeId||null;
      if(existing.length){
        const e=existing[0];
        if(!employeeId&&data.deviceEmployeeCode){const m=await q('SELECT employee_id FROM device_employee_mappings WHERE device_id=? AND company_id=? AND device_employee_code=?',[cred.device_id,cred.company_id,data.deviceEmployeeCode]);employeeId=m[0]?.employee_id||null}
        if((employeeId&&e.employee_id!==employeeId)||e.occurred_at!==occurredAt||e.direction!==data.direction){
          await q('UPDATE device_event_log SET conflict_count=conflict_count+1,last_seen_at=? WHERE device_id=? AND external_id=?',[new Date().toISOString(),cred.device_id,data.externalId]);
          return {status:409,body:{error:'Event identifier already used with different data.'}};
        }
        await q('UPDATE device_event_log SET duplicate_count=duplicate_count+1,last_seen_at=? WHERE device_id=? AND external_id=?',[new Date().toISOString(),cred.device_id,data.externalId]);
        return {status:200,body:{id:e.punch_id,replayed:true}};
      }
      const held=await q("SELECT id,occurred_at,direction,employee_id,device_employee_code FROM device_event_log WHERE device_id=? AND external_id=? AND status='sealed_hold'",[cred.device_id,data.externalId]);
      if(held.length){const h=held[0];if(h.occurred_at!==occurredAt||h.direction!==data.direction||(data.employeeId&&h.employee_id!==data.employeeId)||(data.deviceEmployeeCode&&h.device_employee_code!==data.deviceEmployeeCode)){await q('UPDATE device_event_log SET conflict_count=conflict_count+1,last_seen_at=? WHERE id=?',[new Date().toISOString(),h.id]);return {status:409,body:{error:'Event identifier already used with different data.'}}}await q('UPDATE device_event_log SET duplicate_count=duplicate_count+1,last_seen_at=? WHERE id=?',[new Date().toISOString(),h.id]);return {status:202,body:{status:'held',id:h.id,reason:'Event is held for a protected period.'}}}
      const base={external_id:data.externalId,occurred_at:occurredAt,direction:data.direction,device_employee_code:data.deviceEmployeeCode||null};
      if(data.deviceEmployeeCode){
        const m=await q('SELECT employee_id FROM device_employee_mappings WHERE device_id=? AND company_id=? AND device_employee_code=?',[cred.device_id,cred.company_id,data.deviceEmployeeCode]);
        if(!m.length){const id=await logEvent(q,cred,{...base,status:'unmapped',reason:'No employee mapping for this device user code.'});return {status:202,body:{status:'held',id,reason:'No employee mapping for this device user code. The event is stored and can be processed after mapping.'}}}
        employeeId=m[0].employee_id;
      }
      const emp=await q('SELECT id FROM employees WHERE id=? AND company_id=? AND status=?',[employeeId,cred.company_id,'Active']);
      if(!emp.length){await logEvent(q,cred,{...base,employee_id:null,status:'rejected',reason:'Employee not found or not active in this company.'});return {status:404,body:{error:'Employee not found.'}}}
      const sealed=await sealedPeriod(q,cred.company_id,employeeId,occurredAt);if(sealed){const id=await logEvent(q,cred,{...base,employee_id:employeeId,status:'sealed_hold',reason:`Protected period ${sealed}; review after authorized reopening.`});await audit(q,{id:cred.device_id,company_id:cred.company_id},'device.sealed_event_held',id);return {status:202,body:{status:'held',id,reason:'Event stored for review; it may affect a protected period.'}}}
      const punchId=await createPunch(q,cred,{employeeId,occurredAt,direction:data.direction,externalId:data.externalId},audit);
      await logEvent(q,cred,{...base,employee_id:employeeId,status:'accepted',reason:null,punch_id:punchId});
      return {status:201,body:{id:punchId,replayed:false}};
    });
    res.status(result.status).json(result.body);
  }));

  app.get('/api/devices/events',auth,can('devices.manage'),wrap(async(req,res)=>{
    const status=req.query.status?z.enum(['accepted','unmapped','sealed_hold','rejected','dismissed','attention']).parse(req.query.status):null;
    const where=status==='attention'?" AND (l.status IN ('unmapped','sealed_hold','rejected') OR l.conflict_count>0)":status?' AND l.status=?':'';
    res.json(await db.query(`SELECT l.id,l.device_id,d.name AS device_name,d.code AS device_code,l.external_id,l.received_at,l.last_seen_at,l.occurred_at,l.direction,l.device_employee_code,l.status,l.reason,l.duplicate_count,l.conflict_count,l.resolved_at,e.display_name FROM device_event_log l JOIN devices d ON d.id=l.device_id LEFT JOIN employees e ON e.id=l.employee_id WHERE l.company_id=?${where} ORDER BY l.received_at DESC LIMIT 300`,status&&status!=='attention'?[req.user.company_id,status]:[req.user.company_id]));
  }));
  // Process only held events with an active mapping and no identifier conflict, in bounded batches.
  app.post('/api/devices/events/reprocess-mapped',auth,can('devices.manage'),wrap(async(req,res)=>{
    const processed=await db.transaction(async q=>{
      await q('UPDATE companies SET name=name WHERE id=?',[req.user.company_id]);
      const rows=await q("SELECT l.id,l.device_id,l.company_id,l.occurred_at,l.direction,l.external_id,m.employee_id FROM device_event_log l JOIN device_employee_mappings m ON m.device_id=l.device_id AND m.company_id=l.company_id AND m.device_employee_code=l.device_employee_code JOIN employees e ON e.id=m.employee_id AND e.company_id=m.company_id WHERE l.company_id=? AND l.status='unmapped' AND l.conflict_count=0 AND e.status='Active' ORDER BY l.received_at,l.id LIMIT 100",[req.user.company_id]);
      let count=0;for(const l of rows){const sealed=await sealedPeriod(q,l.company_id,l.employee_id,l.occurred_at);if(sealed){await q('UPDATE device_event_log SET status=?,employee_id=?,reason=? WHERE id=? AND company_id=?',['sealed_hold',l.employee_id,`Protected period ${sealed}; review after authorized reopening.`,l.id,l.company_id]);continue}const punchId=await createPunch(q,{device_id:l.device_id,company_id:l.company_id},{employeeId:l.employee_id,occurredAt:l.occurred_at,direction:l.direction,externalId:l.external_id},audit);await q('UPDATE device_event_log SET status=?,employee_id=?,punch_id=?,reason=?,resolved_by=?,resolved_at=? WHERE id=? AND company_id=?',['accepted',l.employee_id,punchId,'Processed after mapping',req.user.id,new Date().toISOString(),l.id,l.company_id]);await audit(q,req.user,'device.event_reprocessed',l.id);count++}
      return count;
    });res.json({processed});
  }));
  // Process a held event after its device user code has been mapped. The original timestamp is preserved.
  app.post('/api/devices/events/:id/reprocess',auth,can('devices.manage'),wrap(async(req,res)=>{
    const result=await db.transaction(async q=>{
      await q('UPDATE companies SET name=name WHERE id=?',[req.user.company_id]);
      const rows=await q('SELECT * FROM device_event_log WHERE id=? AND company_id=?',[req.params.id,req.user.company_id]);
      if(!rows.length)throw fail('Event not found.',404);
      const l=rows[0];if(!['unmapped','sealed_hold'].includes(l.status))throw fail('Only held events can be processed.',409);if(l.conflict_count)throw fail('Conflicting event identifiers need review before processing.',409);
      const m=l.employee_id?[{employee_id:l.employee_id}]:await q('SELECT employee_id FROM device_employee_mappings WHERE device_id=? AND company_id=? AND device_employee_code=?',[l.device_id,l.company_id,l.device_employee_code]);
      if(!m.length)throw fail('There is still no mapping for this device user code.',409);
      if(await sealedPeriod(q,l.company_id,m[0].employee_id,l.occurred_at))throw fail('The affected period is protected; reopen before processing.',409);
      const emp=await q('SELECT id FROM employees WHERE id=? AND company_id=? AND status=?',[m[0].employee_id,l.company_id,'Active']);if(!emp.length)throw fail('Mapped employee is not active.',409);
      const cred={device_id:l.device_id,company_id:l.company_id};
      const punchId=await createPunch(q,cred,{employeeId:m[0].employee_id,occurredAt:l.occurred_at,direction:l.direction,externalId:l.external_id},audit);
      await q('UPDATE device_event_log SET status=?,employee_id=?,punch_id=?,reason=?,resolved_by=?,resolved_at=? WHERE id=?',['accepted',m[0].employee_id,punchId,'Processed after mapping',req.user.id,new Date().toISOString(),l.id]);
      await audit(q,req.user,'device.event_reprocessed',l.id);
      return {punchId};
    });
    res.json(result);
  }));
  app.post('/api/devices/events/:id/dismiss',auth,can('devices.manage'),wrap(async(req,res)=>{
    const d=z.object({reason:text(1,500)}).parse(req.body);
    await db.transaction(async q=>{
      const rows=await q('SELECT status FROM device_event_log WHERE id=? AND company_id=?',[req.params.id,req.user.company_id]);
      if(!rows.length)throw fail('Event not found.',404);if(!['unmapped','rejected'].includes(rows[0].status))throw fail('Only held or rejected events can be dismissed.',409);
      await q('UPDATE device_event_log SET status=?,reason=?,resolved_by=?,resolved_at=? WHERE id=?',['dismissed',d.reason,req.user.id,new Date().toISOString(),req.params.id]);
      await audit(q,req.user,'device.event_dismissed',req.params.id);
    });
    res.status(204).end();
  }));
}
