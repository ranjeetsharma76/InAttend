// Changes only known fixture names in the explicitly named, isolated preview database.
import {openDatabase} from './database.js';
const db=await openDatabase({provider:'sqlite',sqlitePath:'.data/inattend-india-demo.db'});
await db.transaction(async q=>{
 const companies=await q('SELECT id FROM companies WHERE name IN (?,?)',['India Sample Company (Demo)','India Enterprise']);
 if(companies.length!==1)throw new Error('The expected isolated preview company was not found.');
 const company=companies[0].id;
 for(const [before,after] of [['Demo Administrator','Administrator'],['Ananya Sharma (Demo)','Ananya Sharma'],['Rahul Mehta (Demo)','Rahul Mehta'],['Priya Nair (Demo)','Priya Nair'],['Aarav Patel (Demo)','Aarav Patel']]){
  await q('UPDATE employees SET display_name=? WHERE company_id=? AND display_name=?',[after,company,before]);
  await q('UPDATE users SET display_name=? WHERE company_id=? AND display_name=?',[after,company,before]);
 }
 for(let i=1;i<=5;i++)await q('UPDATE employees SET employee_number=? WHERE company_id=? AND employee_number=?',[`EMP-${String(i).padStart(3,'0')}`,company,`DEMO-${String(i).padStart(3,'0')}`]);
 for(const [before,after] of [['Bengaluru (Demo)','Bengaluru'],['Pune (Demo)','Pune']])await q('UPDATE sites SET name=? WHERE company_id=? AND name=?',[after,company,before]);
 for(const name of ['Republic Day','Independence Day','Gandhi Jayanti','Christmas Day'])await q('UPDATE leave_holidays SET name=? WHERE company_id=? AND name=?',[name,company,`${name} (sample)`]);
 await q('UPDATE companies SET name=? WHERE id=?',['India Enterprise',company]);
});
await db.close();
console.log('Updated known preview names; attendance and event records were retained.');
