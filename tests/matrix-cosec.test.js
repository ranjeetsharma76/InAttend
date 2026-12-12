import test from 'node:test';
import assert from 'node:assert/strict';
import {previewMatrixEvent} from '../server/domain/matrix-cosec.js';

test('Matrix event preview requires explicit direction, offset and rollover context',()=>{
 const event={'device-type':'0','serial-no':'ABC123456789','seq-no':'42',evt_id:'101','field-1':'777','field-3':'entry','date-yyyy':'2026','date-mm':'12','date-dd':'12','time-hh':'09','time-mm':'15','time-ss':'00'};
 const config={offset:'+05:30',entryCode:'entry',exitCode:'exit',sequenceEpoch:'cycle1'};
 assert.deepEqual(previewMatrixEvent(event,config),{externalId:'matrix-ABC123456789-cycle1-42',deviceEmployeeCode:'777',occurredAt:'2026-12-12T03:45:00.000Z',direction:'IN'});
 assert.throws(()=>previewMatrixEvent({...event,evt_id:'151'},config),/Only User Allowed/);
 assert.throws(()=>previewMatrixEvent({...event,'field-3':'unknown'},config),/Unrecognized/);
 assert.throws(()=>previewMatrixEvent({...event,'date-mm':'02','date-dd':'30'},config),/calendar/);
 assert.throws(()=>previewMatrixEvent(event,{...config,sequenceEpoch:''}),/epoch/);
 assert.throws(()=>previewMatrixEvent(event,{...config,entryCode:'exit'}),/Distinct/);
});
