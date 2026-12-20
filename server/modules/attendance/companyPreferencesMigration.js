import {readFileSync} from 'node:fs';

// The legacy table remains intact for rollback and staged upgrades.
export const companyPreferencesMigration={
  version:72,name:'company_user_preferences',statements:[],
  async run(q,provider){
    if(provider==='sqlite'||provider==='mysql'){
      await q('CREATE TABLE company_user_preferences (company_id VARCHAR(64) NOT NULL REFERENCES companies(id), user_id VARCHAR(64) NOT NULL REFERENCES users(id), scope VARCHAR(64) NOT NULL, data TEXT NOT NULL, updated_at VARCHAR(40) NOT NULL, PRIMARY KEY (company_id,user_id,scope))');
      await q('INSERT INTO company_user_preferences (company_id,user_id,scope,data,updated_at) SELECT company_id,user_id,scope,data,updated_at FROM user_preferences');
      return;
    }
    if(!['postgres','mssql'].includes(provider))throw new Error('Unsupported company preferences migration provider.');
    const sql=readFileSync(new URL(`../../../migrations/${provider}/0072_company_user_preferences.sql`,import.meta.url),'utf8');
    for(const batch of sql.split(provider==='mssql'?/^\s*GO\s*$/im:/^-- @batch\s*$/m).map(s=>s.trim()).filter(Boolean))await q(batch);
  }
};
