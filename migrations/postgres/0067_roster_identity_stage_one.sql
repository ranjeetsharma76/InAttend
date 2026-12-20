CREATE TABLE IF NOT EXISTS roster_identities (id varchar(64) PRIMARY KEY, company_id varchar(64) NOT NULL, employee_id varchar(64) NOT NULL, created_at varchar(40) NOT NULL, UNIQUE(company_id,id), FOREIGN KEY(company_id) REFERENCES companies(id), FOREIGN KEY(employee_id) REFERENCES employees(id));
INSERT INTO roster_identities(id,company_id,employee_id,created_at) SELECT id,company_id,employee_id,created_at FROM shift_rosters;
CREATE INDEX IF NOT EXISTS roster_identity_employee ON roster_identities(company_id,employee_id,id);
