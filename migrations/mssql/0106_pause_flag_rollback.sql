-- Block the 0105 rollback entry point until ambiguous checkpoint JSON is rejected.
-- A database owner or sysadmin can bypass DENY and must not execute this procedure.
IF OBJECT_ID(N'dbo.inattend_fm_v4_execute_rollback', N'P') IS NULL
  THROW 51060, 'Expected rollback procedure is missing; safety pause not applied.', 1;
DENY EXECUTE ON OBJECT::dbo.inattend_fm_v4_execute_rollback TO public;
