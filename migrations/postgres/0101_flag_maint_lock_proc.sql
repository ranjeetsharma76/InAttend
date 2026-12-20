-- Migration 0101 paired no-op for PostgreSQL.
-- PostgreSQL uses LOCK TABLE ... IN SHARE ROW EXCLUSIVE MODE in networkFlagBackfill.js
-- and does not require SQL Server's DENY ... TO public certificate-signing lock procedure.
SELECT 1;
