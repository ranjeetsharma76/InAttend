// Exact staged module bodies used by migration 0110 and integrity tests.
const prior={
 checkpoint:{name:'inattend_fm_v7_record_checkpoint',hash:'534756d781cfd80896c8f3a71b17432fa3d5b1d14b81a64cec50df60f0f0ca08',cert:'inattend_flag_cutover_v7_cert'},
 cutover:{name:'inattend_fm_v7_execute_cutover',hash:'c42bd7609e1ae3a9211aaa993e0aed474b8f11c11fe1099ce98e6a596babc553',cert:'inattend_flag_cutover_v7_cert'},
 rollback:{name:'inattend_fm_v6_operator_rollback',hash:'3f8e31c38fe1d762798a1cf7d82d7bd5b31e9a8d2a276ba0690dd3e63a942489',cert:'inattend_flag_maint_v6_cert'},
};
const uuid=name=>`IF @${name} IS NULL OR DATALENGTH(@${name})<>72 OR TRY_CONVERT(UNIQUEIDENTIFIER,@${name}) IS NULL OR LOWER(@${name}) COLLATE Latin1_General_100_BIN2<>LOWER(CONVERT(NVARCHAR(36),TRY_CONVERT(UNIQUEIDENTIFIER,@${name}))) COLLATE Latin1_General_100_BIN2 THROW 51300,'Canonical UUID required.',1;`;
const trusted=({name,hash,cert})=>`IF ISNULL(HAS_PERMS_BY_NAME(DB_NAME(),N'DATABASE',N'VIEW DEFINITION'),0)<>1 OR ISNULL(LOWER(CONVERT(VARCHAR(64),HASHBYTES('SHA2_256',OBJECT_DEFINITION(OBJECT_ID(N'dbo.${name}'))),2)),N'')<>N'${hash}' OR (SELECT COUNT(*) FROM sys.crypt_properties cp JOIN sys.certificates c ON c.thumbprint=cp.thumbprint WHERE cp.class=1 AND cp.crypt_type=N'SPVC' AND cp.major_id=OBJECT_ID(N'dbo.${name}') AND c.name=N'${cert}' AND c.pvt_key_encryption_type=N'NA')<>1 OR EXISTS(SELECT 1 FROM sys.crypt_properties cp WHERE cp.class=1 AND cp.major_id=OBJECT_ID(N'dbo.${name}') AND (cp.crypt_type<>N'SPVC' OR cp.thumbprint<>(SELECT thumbprint FROM sys.certificates WHERE name=N'${cert}'))) THROW 51301,'Prior maintenance procedure integrity cannot be verified.',1;`;
const body=(name,args,checks,target,pass)=>`CREATE PROCEDURE dbo.${name} ${args}\nAS\nBEGIN\n SET NOCOUNT ON;\n ${checks.join('\n ')}\n ${trusted(target)}\n EXEC dbo.${target.name} ${pass};\nEND;`;
export const V8_OPERATOR_DEFINITIONS=Object.freeze({
 inattend_fm_v8_record_checkpoint:body('inattend_fm_v8_record_checkpoint','@checkpoint_id NVARCHAR(64),@reason NVARCHAR(500)',[uuid('checkpoint_id')],prior.checkpoint,'@checkpoint_id,@reason'),
 inattend_fm_v8_execute_cutover:body('inattend_fm_v8_execute_cutover','@event_id NVARCHAR(64),@checkpoint_id NVARCHAR(64),@reason NVARCHAR(500)',[uuid('event_id'),uuid('checkpoint_id')],prior.cutover,'@event_id,@checkpoint_id,@reason'),
 inattend_fm_v8_operator_rollback:body('inattend_fm_v8_operator_rollback','@event_id NVARCHAR(64),@checkpoint_id NVARCHAR(64),@reason NVARCHAR(500)',[uuid('event_id'),uuid('checkpoint_id')],prior.rollback,'@event_id,@checkpoint_id,@reason'),
});
export const V8_PRIOR_PROCEDURES=Object.freeze(prior);
