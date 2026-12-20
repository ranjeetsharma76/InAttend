CREATE TABLE company_user_preferences (
  company_id NVARCHAR(64) NOT NULL REFERENCES companies(id),
  user_id NVARCHAR(64) NOT NULL REFERENCES users(id),
  scope NVARCHAR(64) NOT NULL,
  data NVARCHAR(MAX) NOT NULL,
  updated_at NVARCHAR(40) NOT NULL,
  PRIMARY KEY (company_id, user_id, scope)
);
GO
INSERT INTO company_user_preferences (company_id,user_id,scope,data,updated_at)
SELECT company_id,user_id,scope,data,updated_at FROM user_preferences;
