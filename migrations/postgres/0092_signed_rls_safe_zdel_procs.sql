-- Migration 0092 (PostgreSQL pair): no-op.
-- On PostgreSQL, table owners bypass RLS unless FORCE ROW LEVEL SECURITY is set,
-- and RLS predicates bind to current_setting('inattend.company_id', true) plus session_user.
SELECT 1;
