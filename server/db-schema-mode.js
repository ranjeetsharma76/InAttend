// Production network databases can never opt back into startup migrations.
export function startupSchemaMode({provider,production,requested}){
 if(requested!==undefined&&requested!==''&&!['migrate','verify'].includes(requested))throw new Error('Invalid startup schema mode.');
 if(provider==='mssql'||(production&&provider==='postgres'))return 'verify';
 return requested||'migrate';
}

// Verify all expected migrations, not just the highest version: gaps are unsafe.
export async function verifySchema(query,migrations){
 let rows;
 try{rows=await query('SELECT version,name FROM schema_migrations')}
 catch{throw new Error('Database schema is unavailable. Run the dedicated migration command with a migration identity before starting the application.')}
 const applied=new Map(rows.map(row=>[Number(row.version),String(row.name)]));
 const missing=migrations.filter(m=>!applied.has(m.version));
 const mismatched=migrations.filter(m=>applied.has(m.version)&&applied.get(m.version)!==m.name);
 const latest=Math.max(...migrations.map(m=>m.version));
 const newer=[...applied.keys()].filter(version=>version>latest);
 if(missing.length||mismatched.length||newer.length){
  throw new Error(`Database schema verification failed (missing: ${missing.map(m=>m.version).join(',')||'none'}; mismatched: ${mismatched.map(m=>m.version).join(',')||'none'}; newer: ${newer.join(',')||'none'}). Run the matching migration release before starting the application.`);
 }
 return latest;
}
