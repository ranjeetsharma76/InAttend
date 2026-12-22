import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {generateSealedExportPackage} from '../server/modules/integrations/exportTemplates.js';

const payload=JSON.stringify({calculation:{records:[{employeeId:'person',employeeNumber:'E1',payableDays:28}]}});
const sha=createHash('sha256').update(payload).digest('hex');
const user={company_id:'company'};
const input={periodKey:'2026-02',templateType:'PAYROLL_LOP_SUMMARY'};
const leave={employee_id:'person',leave_days:3,paid:1,calendar_snapshot:JSON.stringify({days:[{date:'2026-02-27',classification:'leave'},{date:'2026-02-28',classification:'leave'},{date:'2026-03-01',classification:'leave'}]})};
function query({leaves=[leave],missingDuty=false}={}){
 return async sql=>{
  if(sql.includes('FROM payroll_period_drafts'))return [{id:'draft',state:'Sealed'}];
  if(sql.includes('FROM payroll_sealed_snapshots'))return [{id:'snapshot',version:1,payload,sha256:sha}];
  if(sql.includes('FROM employees e'))return [{id:'person',employee_number:'E1'}];
  if(sql.includes('FROM external_code_mappings'))return [];
  if(sql.includes('FROM leave_requests'))return leaves;
  if(sql.includes('FROM ot_od_records')){if(missingDuty)throw Error('database unavailable');return []}
  if(sql.includes('FROM attendance_daily'))return [];
  throw Error(`Unexpected fixture query: ${sql}`);
 };
}

test('sealed export counts only paid leave days in the selected month',async()=>{
 const pkg=await generateSealedExportPackage(query(),user,input);
 assert.equal(pkg.rows[0][pkg.headers.indexOf('paid_leave_days')],2);
 assert.match(pkg.adminNote,/not frozen/i);
});

test('sealed export leaves unavailable or invalid supplementary values blank and reports them',async()=>{
 const pkg=await generateSealedExportPackage(query({leaves:[{...leave,calendar_snapshot:'invalid'}],missingDuty:true}),user,input);
 assert.equal(pkg.rows[0][pkg.headers.indexOf('paid_leave_days')],'');
 assert.equal(pkg.rows[0][pkg.headers.indexOf('od_days')],'');
 assert.equal(pkg.rows[0][pkg.headers.indexOf('late_count')],0);
 assert.match(pkg.adminNote,/leave snapshots.*review/i);
 assert.match(pkg.adminNote,/On-duty counts unavailable/i);
});
