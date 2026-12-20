// Stage 1: assign a stable identity to every legacy roster without changing its
// row, foreign keys, audit history, or sealed snapshots. Slot reuse is not yet
// enabled: dependent tables still reference shift_rosters.
export const rosterIdentityMigration={version:67,name:'roster_identity_stage_one',statements:[
 'CREATE TABLE IF NOT EXISTS roster_identities (id VARCHAR(64) PRIMARY KEY, company_id VARCHAR(64) NOT NULL, employee_id VARCHAR(64) NOT NULL, created_at VARCHAR(40) NOT NULL, UNIQUE(company_id,id), FOREIGN KEY(company_id) REFERENCES companies(id), FOREIGN KEY(employee_id) REFERENCES employees(id))',
 'INSERT INTO roster_identities(id,company_id,employee_id,created_at) SELECT id,company_id,employee_id,created_at FROM shift_rosters',
 'CREATE INDEX IF NOT EXISTS roster_identity_employee ON roster_identities(company_id,employee_id,id)'
],run:async(q,provider)=>{
 if(provider!=='sqlite')return;
 await q('CREATE TRIGGER roster_identity_from_legacy AFTER INSERT ON shift_rosters BEGIN INSERT INTO roster_identities(id,company_id,employee_id,created_at) VALUES(NEW.id,NEW.company_id,NEW.employee_id,NEW.created_at); END');
 await q("CREATE TRIGGER roster_identity_owner_immutable BEFORE UPDATE OF company_id,employee_id ON shift_rosters WHEN NEW.company_id<>OLD.company_id OR NEW.employee_id<>OLD.employee_id BEGIN SELECT RAISE(ABORT, 'Roster identity owner is immutable'); END");
 for(const op of ['UPDATE','DELETE'])await q(`CREATE TRIGGER roster_identity_no_${op.toLowerCase()} BEFORE ${op} ON roster_identities BEGIN SELECT RAISE(ABORT, 'Roster identities are immutable'); END`);
}};
