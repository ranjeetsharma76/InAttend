-- Immutable snapshots; no module-flag cutover is performed by this migration.
CREATE TABLE dbo.module_flag_cutover_checkpoints (
 id NVARCHAR(64) NOT NULL PRIMARY KEY, actor_id NVARCHAR(64) NOT NULL, reason NVARCHAR(500) NOT NULL,
 legacy_json NVARCHAR(MAX) NOT NULL, staged_json NVARCHAR(MAX) NOT NULL, membership_json NVARCHAR(MAX) NOT NULL, created_at NVARCHAR(40) NOT NULL
);
GO
CREATE TABLE dbo.module_flag_cutover_events (
 id NVARCHAR(64) NOT NULL PRIMARY KEY, checkpoint_id NVARCHAR(64) NOT NULL REFERENCES dbo.module_flag_cutover_checkpoints(id),
 event_type NVARCHAR(24) NOT NULL, actor_id NVARCHAR(64) NOT NULL, reason NVARCHAR(500) NOT NULL,
 details_json NVARCHAR(MAX) NOT NULL, created_at NVARCHAR(40) NOT NULL, UNIQUE(checkpoint_id,event_type)
);
GO
CREATE TRIGGER dbo.flag_checkpoint_immutable ON dbo.module_flag_cutover_checkpoints AFTER UPDATE,DELETE AS BEGIN SET NOCOUNT ON; IF EXISTS(SELECT 1 FROM deleted) THROW 51000,'Flag checkpoints are immutable',1; END;
GO
CREATE TRIGGER dbo.flag_cutover_event_immutable ON dbo.module_flag_cutover_events AFTER UPDATE,DELETE AS BEGIN SET NOCOUNT ON; IF EXISTS(SELECT 1 FROM deleted) THROW 51000,'Flag cutover events are immutable',1; END;
GO
