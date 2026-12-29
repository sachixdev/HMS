-- ============================================================================
-- Migration 005: replace cookie-backed sessions with revocable bearer tokens.
-- Existing browser sessions are invalidated when the sessions table is removed.
-- ============================================================================

DROP TABLE IF EXISTS sessions;

CREATE TABLE IF NOT EXISTS auth_tokens (
  token_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  user_id    BIGINT UNSIGNED NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  expires_at DATETIME NOT NULL,
  PRIMARY KEY (token_hash),
  KEY idx_auth_tokens_user (user_id, expires_at),
  KEY idx_auth_tokens_expires (expires_at),
  CONSTRAINT fk_auth_tokens_user FOREIGN KEY (user_id) REFERENCES users (id)
    ON DELETE CASCADE ON UPDATE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci
  COMMENT='Hashed revocable bearer authentication tokens';
