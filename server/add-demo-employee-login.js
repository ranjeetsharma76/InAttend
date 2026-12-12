// Adds a login only to the explicitly named local demo company; never updates existing accounts.
import {randomUUID} from 'node:crypto';
import {openDatabase} from './database.js';
import {hashPassword} from './security.js';
const db=await openDatabase({provider:'sqlite',sqlitePath:'.data/inattend-india-demo.db'});
await db.transaction(async q=>{
 const company=await q('SELECT id FROM companies WHERE name=?',['India Enterprise']);
 if(company.length!==1)throw new Error('Expected isolated demo company not found.');
 const existing=await q('SELECT id FROM users WHERE username=?',['demo.employee']);if(existing.length){console.log('Demo employee login already exists.');return}
 const employee=await q('SELECT id FROM employees WHERE company_id=? AND employee_number=?',[company[0].id,'EMP-002']);if(employee.length!==1)throw new Error('Demo employee not found.');
 const id=randomUUID();await q('INSERT INTO users(id,company_id,username,display_name,password_hash,role) VALUES(?,?,?,?,?,?)',[id,company[0].id,'demo.employee','Ananya Sharma',hashPassword('Demo-India-2026!'),'employee']);
 await q('INSERT INTO employee_accounts(user_id,company_id,employee_id) VALUES(?,?,?)',[id,company[0].id,employee[0].id]);console.log('Created demo.employee login.');
});
await db.close();
