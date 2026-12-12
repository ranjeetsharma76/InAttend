// Populate only empty birthday fields in the explicitly named sample company.
import {openDatabase} from './database.js';
const db=await openDatabase({provider:'sqlite',sqlitePath:'.data/inattend-india-demo.db'});
await db.transaction(async q=>{
 const companies=await q('SELECT id FROM companies WHERE name=?',['India Enterprise']);if(companies.length!==1)throw new Error('Expected demo company not found.');
 const company=companies[0].id;let count=0;
 for(const [number,offset] of [['EMP-002',7],['EMP-003',14]]){const rows=await q('SELECT id,display_name,birthday_mmdd FROM employees WHERE company_id=? AND employee_number=?',[company,number]);if(!rows.length||rows[0].birthday_mmdd)continue;const day=new Date(Date.now()+offset*86400000).toISOString().slice(5,10);await q('UPDATE employees SET birthday_mmdd=? WHERE id=? AND company_id=?',[day,rows[0].id,company]);count++}
 console.log(`Added ${count} sample team birthday(s).`);
});
await db.close();
