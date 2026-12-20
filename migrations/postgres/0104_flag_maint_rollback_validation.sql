-- Paired PostgreSQL no-op for SQL Server migration 0104 (OPENJSON server-side rollback snapshot validation).
-- PostgreSQL uses sqliteFlagCheckpoint.js / locked transactions rather than SQL Server SPVC-signed modules.
SELECT 1;
