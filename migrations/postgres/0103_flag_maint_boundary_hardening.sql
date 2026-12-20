-- Paired PostgreSQL no-op for SQL Server migration 0103 (server-authoritative signed maintenance boundary).
-- PostgreSQL uses LOCK TABLE and explicit role grants rather than SQL Server certificate-signed modules.
SELECT 1;
