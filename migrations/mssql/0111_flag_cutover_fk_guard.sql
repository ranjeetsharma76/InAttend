-- Additive 0111: guarded signed cutover; no operator or runtime grants.
SET QUOTED_IDENTIFIER ON; SET XACT_ABORT ON;
IF ISNULL(HAS_PERMS_BY_NAME(DB_NAME(),N'DATABASE',N'VIEW DEFINITION'),0)<>1 OR OBJECT_ID(N'dbo.inattend_fm_v9_execute_cutover') IS NOT NULL OR CERT_ID(N'inattend_flag_cutover_v9_cert') IS NOT NULL OR DATABASE_PRINCIPAL_ID(N'inattend_flag_cutover_v9_signer') IS NOT NULL THROW 51410,'Metadata unavailable or object collision.',1;
IF EXISTS(SELECT 1 FROM sys.database_permissions p WHERE p.grantee_principal_id=DATABASE_PRINCIPAL_ID(N'public') AND p.permission_name=N'EXECUTE' AND p.state IN(N'G',N'W') AND (p.class=0 OR (p.class=3 AND SCHEMA_NAME(p.major_id)=N'dbo'))) THROW 51410,'Public execute is too broad.',1;
IF ISNULL(LOWER(CONVERT(VARCHAR(64),HASHBYTES('SHA2_256',OBJECT_DEFINITION(OBJECT_ID(N'dbo.inattend_fm_v8_execute_cutover'))),2)),N'')<>N'29c01738be76e92330ac972ef85dd36e4c3a40c84a2f5f5ade7395c85f57d465' OR (SELECT COUNT(*) FROM sys.crypt_properties cp JOIN sys.certificates c ON c.thumbprint=cp.thumbprint WHERE cp.class=1 AND cp.crypt_type=N'SPVC' AND cp.major_id=OBJECT_ID(N'dbo.inattend_fm_v8_execute_cutover') AND c.name=N'inattend_flag_operator_v8_cert' AND c.pvt_key_encryption_type=N'NA')<>1 OR EXISTS(SELECT 1 FROM sys.crypt_properties cp WHERE cp.class=1 AND cp.major_id=OBJECT_ID(N'dbo.inattend_fm_v8_execute_cutover') AND (cp.crypt_type<>N'SPVC' OR cp.thumbprint<>(SELECT thumbprint FROM sys.certificates WHERE name=N'inattend_flag_operator_v8_cert'))) THROW 51410,'Prior procedure integrity cannot be verified.',1;
EXEC sys.sp_executesql N'CREATE PROCEDURE dbo.inattend_fm_v9_execute_cutover @event_id NVARCHAR(64),@checkpoint_id NVARCHAR(64),@reason NVARCHAR(500)
AS
BEGIN
 SET NOCOUNT ON;
 IF @@TRANCOUNT=0 THROW 51400,''Active transaction required.'',1;
 IF ISNULL(HAS_PERMS_BY_NAME(DB_NAME(),N''DATABASE'',N''VIEW DEFINITION''),0)<>1 THROW 51401,''Database metadata visibility required.'',1;
 DECLARE @locked BIGINT; SELECT @locked=COUNT_BIG(*) FROM dbo.tenant_module_flags WITH (TABLOCKX,HOLDLOCK);
 IF (SELECT COUNT(*) FROM sys.foreign_keys fk JOIN sys.foreign_key_columns fc ON fc.constraint_object_id=fk.object_id JOIN sys.columns col ON col.object_id=fc.parent_object_id AND col.column_id=fc.parent_column_id WHERE fk.parent_object_id=OBJECT_ID(N''dbo.tenant_module_flags'') AND col.name=N''tenant_id'')<>1 OR NOT EXISTS(SELECT 1 FROM sys.foreign_keys fk JOIN sys.foreign_key_columns fc ON fc.constraint_object_id=fk.object_id JOIN sys.columns col ON col.object_id=fc.parent_object_id AND col.column_id=fc.parent_column_id JOIN sys.columns rc ON rc.object_id=fc.referenced_object_id AND rc.column_id=fc.referenced_column_id WHERE fk.parent_object_id=OBJECT_ID(N''dbo.tenant_module_flags'') AND col.name=N''tenant_id'' AND fk.referenced_object_id=OBJECT_ID(N''dbo.companies'') AND rc.name=N''id'' AND fk.is_disabled=0 AND fk.is_not_trusted=0 AND fk.is_not_for_replication=0 AND fk.delete_referential_action=0 AND fk.update_referential_action=0 AND (SELECT COUNT(*) FROM sys.foreign_key_columns f WHERE f.constraint_object_id=fk.object_id)=1) THROW 51402,''Unsafe source foreign key.'',1;
 IF ISNULL(LOWER(CONVERT(VARCHAR(64),HASHBYTES(''SHA2_256'',OBJECT_DEFINITION(OBJECT_ID(N''dbo.inattend_fm_v8_execute_cutover''))),2)),N'''')<>N''29c01738be76e92330ac972ef85dd36e4c3a40c84a2f5f5ade7395c85f57d465'' OR (SELECT COUNT(*) FROM sys.crypt_properties cp JOIN sys.certificates c ON c.thumbprint=cp.thumbprint WHERE cp.class=1 AND cp.crypt_type=N''SPVC'' AND cp.major_id=OBJECT_ID(N''dbo.inattend_fm_v8_execute_cutover'') AND c.name=N''inattend_flag_operator_v8_cert'' AND c.pvt_key_encryption_type=N''NA'')<>1 OR EXISTS(SELECT 1 FROM sys.crypt_properties cp WHERE cp.class=1 AND cp.major_id=OBJECT_ID(N''dbo.inattend_fm_v8_execute_cutover'') AND (cp.crypt_type<>N''SPVC'' OR cp.thumbprint<>(SELECT thumbprint FROM sys.certificates WHERE name=N''inattend_flag_operator_v8_cert''))) THROW 51403,''Prior procedure integrity cannot be verified.'',1;
 EXEC dbo.inattend_fm_v8_execute_cutover @event_id,@checkpoint_id,@reason;
END;';
DECLARE @pw NVARCHAR(128)=CONVERT(NVARCHAR(64),CRYPT_GEN_RANDOM(32),2),@sql NVARCHAR(MAX);
SET @sql=N'CREATE CERTIFICATE inattend_flag_cutover_v9_cert ENCRYPTION BY PASSWORD = '+QUOTENAME(@pw,N'''')+N' WITH SUBJECT = N''InAttend guarded FK cutover'';'; EXEC sys.sp_executesql @sql;
CREATE USER inattend_flag_cutover_v9_signer FROM CERTIFICATE inattend_flag_cutover_v9_cert; REVOKE CONNECT FROM inattend_flag_cutover_v9_signer;
GRANT VIEW DEFINITION TO inattend_flag_cutover_v9_signer;
GRANT SELECT ON OBJECT::dbo.tenant_module_flags TO inattend_flag_cutover_v9_signer;
GRANT EXECUTE ON OBJECT::dbo.inattend_fm_v8_execute_cutover TO inattend_flag_cutover_v9_signer;
SET @sql=N'ADD SIGNATURE TO OBJECT::dbo.inattend_fm_v9_execute_cutover BY CERTIFICATE inattend_flag_cutover_v9_cert WITH PASSWORD = '+QUOTENAME(@pw,N'''')+N';'; EXEC sys.sp_executesql @sql;
ALTER CERTIFICATE inattend_flag_cutover_v9_cert REMOVE PRIVATE KEY;
DENY EXECUTE ON OBJECT::dbo.inattend_fm_v8_execute_cutover TO public;
REVOKE EXECUTE ON OBJECT::dbo.inattend_fm_v9_execute_cutover FROM public;
