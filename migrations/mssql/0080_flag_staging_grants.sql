-- Revoke default public exposure on module-flag staging and cutover tables.
-- Matches migrations 0071 and 0073; grant explicit access only to reviewed operator roles.
DENY SELECT, INSERT, UPDATE, DELETE ON dbo.tenant_module_flags_v2 TO public;
DENY SELECT, INSERT, UPDATE, DELETE ON dbo.module_flag_cutover_checkpoints TO public;
DENY SELECT, INSERT, UPDATE, DELETE ON dbo.module_flag_cutover_events TO public;
GO
