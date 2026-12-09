-- Local-first version: there is no server login any more. The single local
-- user (id 1) stays so that the data model and exports keep their shape.
DROP TABLE IF EXISTS auth_sessions;
DROP TABLE IF EXISTS audit_log;
