-- ============================================================================
-- Migration 004: MySQL-backed HTTP session storage (Phase 3)
-- Used by express-mysql-session (express-session store). Column names must
-- match the store's default schema (session_id, expires, data).
-- `expires` stores a JavaScript timestamp in milliseconds (BIGINT UNSIGNED).
-- Idempotent: uses CREATE TABLE IF NOT EXISTS.
-- ============================================================================

CREATE TABLE IF NOT EXISTS sessions (
  session_id VARCHAR(128) COLLATE utf8mb4_bin NOT NULL,
  expires    BIGINT UNSIGNED NOT NULL,
  data       MEDIUMTEXT COLLATE utf8mb4_bin NULL,
  PRIMARY KEY (session_id),
  KEY idx_sessions_expires (expires)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin
  COMMENT='Server-side login sessions (express-mysql-session)';
