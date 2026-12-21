-- Append-only audit events. This does not create or change security policies.
IF OBJECT_ID(N'dbo.inattend_audit_events_immutable',N'TR') IS NOT NULL
 THROW 51000,'Audit immutability trigger already exists; inspect before migration.',1;
GO
CREATE TRIGGER dbo.inattend_audit_events_immutable ON dbo.audit_events
INSTEAD OF UPDATE, DELETE AS
BEGIN
 SET NOCOUNT ON;
 THROW 51000,'Audit events are append-only.',1;
END;
GO
