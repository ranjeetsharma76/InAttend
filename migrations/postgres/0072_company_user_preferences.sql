CREATE TABLE company_user_preferences (
  company_id VARCHAR(64) NOT NULL REFERENCES companies(id),
  user_id VARCHAR(64) NOT NULL REFERENCES users(id),
  scope VARCHAR(64) NOT NULL,
  data TEXT NOT NULL,
  updated_at VARCHAR(40) NOT NULL,
  PRIMARY KEY (company_id, user_id, scope)
);
-- @batch
INSERT INTO company_user_preferences (company_id,user_id,scope,data,updated_at)
SELECT company_id,user_id,scope,data,updated_at FROM user_preferences;
