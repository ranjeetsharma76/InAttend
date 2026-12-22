import {DatabaseSync} from 'node:sqlite';
import {previewMatrixEvent} from './matrix-cosec.js';

// Adapter-side durable outbox. Credentials are supplied only when sending and are never stored.
// It does not implement the Matrix device login/poll handshake.
export class GatewayQueue {
 constructor(path){
  this.db=new DatabaseSync(path);this.db.exec('PRAGMA journal_mode=WAL');this.db.exec('PRAGMA busy_timeout=5000');
  this.db.exec("CREATE TABLE IF NOT EXISTS outbox (external_id TEXT PRIMARY KEY, payload TEXT NOT NULL, state TEXT NOT NULL, last_status INTEGER, created_at TEXT NOT NULL)");
  this.db.exec("CREATE TABLE IF NOT EXISTS quarantine (external_id TEXT PRIMARY KEY, event_id TEXT NOT NULL, payload TEXT NOT NULL, received_at TEXT NOT NULL)");
  this.db.exec('CREATE TABLE IF NOT EXISTS rollover_ack (external_id TEXT PRIMARY KEY, next_epoch TEXT NOT NULL, reason TEXT NOT NULL, acknowledged_at TEXT NOT NULL)');
 }
 enqueueMatrix(event,config){return this.enqueue(previewMatrixEvent(event,config))}
 quarantineMatrix(event,config){
  if(!/^\d{1,5}$/.test(event.evt_id||'')||event.evt_id==='101')throw new Error('Invalid non-attendance event.');
  const keys=['device-type','serial-no','seq-no','evt_id','date-dd','date-mm','date-yyyy','time-hh','time-mm','time-ss','field-1','field-2','field-3','field-4','field-5'];
  if(Object.keys(event).some(k=>!keys.includes(k))||Object.values(event).some(v=>typeof v!=='string'||v.length>256))throw new Error('Unsupported event fields.');
  const id=previewMatrixEvent({...event,evt_id:'101','field-1':'1','field-3':config.entryCode},config).externalId;
  const payload=JSON.stringify(Object.fromEntries(keys.filter(k=>Object.hasOwn(event,k)).map(k=>[k,event[k]])));
  this.db.exec('BEGIN IMMEDIATE');try{
   if(this.db.prepare('SELECT external_id FROM outbox WHERE external_id=?').get(id))throw new Error('Event identifier conflicts with attendance evidence.');
   const prior=this.db.prepare('SELECT payload FROM quarantine WHERE external_id=?').get(id);
   if(prior){if(prior.payload!==payload)throw new Error('Event identifier conflicts with a quarantined event.');this.db.exec('COMMIT');return {duplicate:true}}
   this.db.prepare('INSERT INTO quarantine(external_id,event_id,payload,received_at) VALUES(?,?,?,?)').run(id,event.evt_id,payload,new Date().toISOString());this.db.exec('COMMIT');return {duplicate:false};
  }catch(e){this.db.exec('ROLLBACK');throw e}
 }
 enqueue(event){
  if(!event||typeof event.externalId!=='string'||!event.externalId||event.externalId.length>128||typeof event.deviceEmployeeCode!=='string'||!event.deviceEmployeeCode||!['IN','OUT'].includes(event.direction)||typeof event.occurredAt!=='string'||!Number.isFinite(Date.parse(event.occurredAt)))throw new Error('Invalid gateway event.');
  const payload=JSON.stringify({externalId:event.externalId,deviceEmployeeCode:event.deviceEmployeeCode,occurredAt:new Date(event.occurredAt).toISOString(),direction:event.direction});
  this.db.exec('BEGIN IMMEDIATE');try{
   if(this.db.prepare('SELECT external_id FROM quarantine WHERE external_id=?').get(event.externalId))throw new Error('Event identifier conflicts with a quarantined event.');
   const prior=this.db.prepare('SELECT payload,state FROM outbox WHERE external_id=?').get(event.externalId);
   if(prior){if(prior.payload!==payload)throw new Error('Event identifier already queued with different data.');this.db.exec('COMMIT');return {state:prior.state,duplicate:true}}
   this.db.prepare('INSERT INTO outbox(external_id,payload,state,created_at) VALUES(?,?,?,?)').run(event.externalId,payload,'pending',new Date().toISOString());this.db.exec('COMMIT');return {state:'pending',duplicate:false};
  }catch(e){this.db.exec('ROLLBACK');throw e}
 }
 list(){return this.db.prepare('SELECT external_id,state,last_status,created_at FROM outbox ORDER BY created_at,external_id').all()}
 listQuarantine(){return this.db.prepare('SELECT external_id,event_id,payload,received_at FROM quarantine ORDER BY received_at,external_id').all()}
 acknowledgeRollover(id,nextEpoch,reason){
  if(!/^[A-Za-z0-9_-]{1,32}$/.test(nextEpoch||'')||typeof reason!=='string'||!reason.trim()||reason.length>500)throw new Error('A new epoch and reason are required.');
  this.db.exec('BEGIN IMMEDIATE');try{
   const row=this.db.prepare("SELECT payload FROM quarantine WHERE external_id=? AND event_id='452'").get(id);if(!row)throw new Error('Quarantined rollover not found.');
   const event=JSON.parse(row.payload),prefix=`matrix-${event['serial-no'].toUpperCase()}-`,suffix=`-${event['seq-no']}`;
   if(!id.startsWith(prefix)||!id.endsWith(suffix))throw new Error('Invalid rollover identifier.');
   const old=id.slice(prefix.length,id.length-suffix.length);if(old===nextEpoch)throw new Error('The new epoch must differ from the previous epoch.');
   const prior=this.db.prepare('SELECT next_epoch FROM rollover_ack WHERE external_id=?').get(id);if(prior){if(prior.next_epoch!==nextEpoch)throw new Error('Rollover already acknowledged with a different epoch.');this.db.exec('COMMIT');return {duplicate:true}}
   const used=[...this.db.prepare('SELECT external_id FROM outbox').all(),...this.db.prepare('SELECT external_id FROM quarantine').all()].some(x=>x.external_id.startsWith(`${prefix}${nextEpoch}-`));
   if(used)throw new Error('The new epoch has already been used for this device.');
   this.db.prepare('INSERT INTO rollover_ack(external_id,next_epoch,reason,acknowledged_at) VALUES(?,?,?,?)').run(id,nextEpoch,reason.trim(),new Date().toISOString());this.db.exec('COMMIT');return {duplicate:false};
  }catch(e){this.db.exec('ROLLBACK');throw e}
 }
 rolloverAcknowledged(event,nextEpoch){
  if(event.evt_id!=='452')return false;
  const keys=['device-type','serial-no','seq-no','evt_id','date-dd','date-mm','date-yyyy','time-hh','time-mm','time-ss','field-1','field-2','field-3','field-4','field-5'];
  if(Object.keys(event).some(k=>!keys.includes(k)))return false;
  const payload=JSON.stringify(Object.fromEntries(keys.filter(k=>Object.hasOwn(event,k)).map(k=>[k,event[k]])));
  return !!this.db.prepare("SELECT q.external_id FROM quarantine q JOIN rollover_ack a ON a.external_id=q.external_id WHERE q.event_id='452' AND q.payload=? AND a.next_epoch=?").get(payload,nextEpoch);
 }
 async heartbeat({baseUrl,token,fetcher=fetch}){
  const url=new URL(baseUrl);if(url.protocol!=='https:'&&!(url.protocol==='http:'&&['127.0.0.1','localhost','[::1]'].includes(url.hostname)))throw new Error('Use HTTPS or a loopback HTTP endpoint.');
  if(url.username||url.password||url.search||url.hash||!token)throw new Error('Invalid gateway configuration.');
  const r=await fetcher(new URL('/api/device-heartbeat',url),{method:'POST',headers:{authorization:`Bearer ${token}`},signal:AbortSignal.timeout(10000)});if(!r.ok)throw new Error('Gateway check-in failed.');return true;
 }
 async flush({baseUrl,token,fetcher=fetch,limit=100,heldId}){
  const url=new URL(baseUrl);if(url.protocol!=='https:'&&!(url.protocol==='http:'&&['127.0.0.1','localhost','[::1]'].includes(url.hostname)))throw new Error('Use HTTPS or a loopback HTTP endpoint.');
  if(url.username||url.password||url.search||url.hash||!token||!Number.isInteger(limit)||limit<1||limit>500)throw new Error('Invalid gateway configuration.');
  const rows=heldId!==undefined ? this.db.prepare("SELECT external_id,payload FROM outbox WHERE state='held' AND external_id=?").all(heldId) : this.db.prepare("SELECT external_id,payload FROM outbox WHERE state='pending' ORDER BY created_at,external_id LIMIT ?").all(limit),result={accepted:0,held:0,blocked:0,pending:0};
  for(const row of rows){let response;try{response=await fetcher(new URL('/api/device-events',url),{method:'POST',headers:{authorization:`Bearer ${token}`,'content-type':'application/json'},body:row.payload,signal:AbortSignal.timeout(10000)})}catch{result.pending++;break}
   const status=response.status;
   if([200,201,202].includes(status)){const state=status===202?'held':'accepted';this.db.prepare('UPDATE outbox SET state=?,last_status=? WHERE external_id=?').run(state,status,row.external_id);result[state]++;continue}
   if(status===401||status===403||status===429||status>=500){result.pending++;break}
   this.db.prepare("UPDATE outbox SET state='blocked',last_status=? WHERE external_id=?").run(status,row.external_id);result.blocked++;
  }if(heldId!==undefined){if(!rows.length)throw Error("Expected a held event.");return result}result.pending=Number(this.db.prepare("SELECT COUNT(*) AS count FROM outbox WHERE state='pending'").get().count);return result;
 }
 close(){this.db.close()}
}
