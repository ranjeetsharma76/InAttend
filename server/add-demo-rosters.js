// Adds sample shifts only where demo punch evidence already exists and no shift is assigned.
import {randomUUID} from 'node:crypto';
import {openDatabase} from './database.js';
const db=await openDatabase({provider:'sqlite',sqlitePath:'.data/inattend-india-demo.db'});
await db.transaction(async q=>{
 const company=await q('SELECT id FROM companies WHERE name=?',['India Enterprise']);if(company.length!==1)throw new Error('Expected isolated demo company not found.');
 const c=company[0].id,admin=(await q('SELECT id FROM users WHERE company_id=? AND username=?',[c,'demo.admin']))[0];if(!admin)throw new Error('Demo administrator not found.');
 const employees=await q('SELECT id FROM employees WHERE company_id=? AND employee_number IN (?,?)',[c,'EMP-001','EMP-002']);let count=0;
 for(const e of employees){const punches=await q('SELECT occurred_at FROM punches WHERE company_id=? AND employee_id=? AND source=? AND direction=? ORDER BY occurred_at DESC LIMIT 5',[c,e.id,'Demo','IN']);for(const p of punches){const date=p.occurred_at.slice(0,10),exists=await q('SELECT id FROM active_shift_rosters WHERE company_id=? AND employee_id=? AND shift_date=?',[c,e.id,date]);if(exists.length)continue;await q('INSERT INTO shift_rosters(id,company_id,employee_id,shift_date,shift_start,shift_end,capture_start,capture_end,grace_minutes,created_at,created_by) VALUES(?,?,?,?,?,?,?,?,?,?,?)',[randomUUID(),c,e.id,date,date+'T03:30:00.000Z',date+'T12:00:00.000Z',date+'T03:00:00.000Z',date+'T12:30:00.000Z',10,new Date().toISOString(),admin.id]);count++}}
 console.log(`Added ${count} demo roster(s).`);
});
await db.close();
