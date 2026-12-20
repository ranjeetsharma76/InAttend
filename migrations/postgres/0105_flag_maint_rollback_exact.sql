-- Paired PostgreSQL no-op for SQL Server migration 0105 (BIN2 + DATALENGTH + NULL-safe rollback validation).
-- PostgreSQL uses strict JS comparisons inside sqliteFlagCheckpoint.js / locked transactions.
SELECT 1;
