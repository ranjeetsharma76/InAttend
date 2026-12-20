import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {companyPreferencesMigration} from '../server/modules/attendance/companyPreferencesMigration.js';

test('company preference migration preserves legacy rows and allows one scope per company',async()=>{
  const db=new DatabaseSync(':memory:');
  try{
    db.exec("CREATE TABLE companies(id VARCHAR(64) PRIMARY KEY); CREATE TABLE users(id VARCHAR(64) PRIMARY KEY); CREATE TABLE user_preferences(user_id VARCHAR(64),company_id VARCHAR(64),scope VARCHAR(64),data TEXT,updated_at VARCHAR(40),PRIMARY KEY(user_id,scope)); INSERT INTO companies VALUES('a'),('b'); INSERT INTO users VALUES('u'); INSERT INTO user_preferences VALUES('u','a','global','legacy','2026');");
    await companyPreferencesMigration.run(async sql=>db.exec(sql),'sqlite');
    db.exec("INSERT INTO company_user_preferences VALUES('b','u','global','new','2026')");
    const rows=db.prepare('SELECT company_id,data FROM company_user_preferences ORDER BY company_id').all().map(x=>({...x}));
    assert.deepEqual(rows,[{company_id:'a',data:'legacy'},{company_id:'b',data:'new'}]);
    assert.equal(db.prepare('SELECT data FROM user_preferences').get().data,'legacy');
    assert.throws(()=>db.exec("INSERT INTO company_user_preferences VALUES('a','u','global','duplicate','2026')"));
  }finally{db.close()}
});
