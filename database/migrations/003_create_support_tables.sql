-- ============================================================================
-- Migration 003: support tables
-- notifications, audit_logs
-- Idempotent: uses CREATE TABLE IF NOT EXISTS.
-- ============================================================================

CREATE TABLE IF NOT EXISTS notifications (
  id         BIGINT UNSIGNED  NOT NULL AUTO_INCREMENT,
  user_id    BIGINT UNSIGNED  NULL COMMENT 'Target user (NULL = broadcast to a role)',
  role_id    TINYINT UNSIGNED NULL COMMENT 'Target role for broadcasts',
  title      VARCHAR(120)     NOT NULL,
  message    VARCHAR(500)     NOT NULL,
  type       ENUM('INFO','SUCCESS','WARNING','CRITICAL') NOT NULL DEFAULT 'INFO',
  link       VARCHAR(255)     NULL,
  is_read    TINYINT(1)       NOT NULL DEFAULT 0,
  read_at    DATETIME         NULL,
  created_at DATETIME         NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_notifications_user (user_id, is_read, created_at),
  KEY idx_notifications_role (role_id, is_read, created_at),
  CONSTRAINT fk_notifications_user FOREIGN KEY (user_id) REFERENCES users (id)
    ON DELETE CASCADE ON UPDATE RESTRICT,
  CONSTRAINT fk_notifications_role FOREIGN KEY (role_id) REFERENCES roles (id)
    ON DELETE CASCADE ON UPDATE RESTRICT,
  CONSTRAINT chk_notifications_target CHECK (user_id IS NOT NULL OR role_id IS NOT NULL)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci
  COMMENT='In-app notifications';

CREATE TABLE IF NOT EXISTS audit_logs (
  id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  user_id     BIGINT UNSIGNED NULL COMMENT 'NULL for anonymous or system actions',
  action      VARCHAR(60)     NOT NULL COMMENT 'e.g. LOGIN, PATIENT_REGISTERED, PRIORITY_ESCALATED',
  entity_type VARCHAR(40)     NOT NULL COMMENT 'e.g. PATIENT, QUEUE_ENTRY, APPOINTMENT',
  entity_id   VARCHAR(64)     NULL,
  description VARCHAR(255)    NULL,
  metadata    JSON            NULL,
  ip_address  VARCHAR(45)     NULL,
  created_at  DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_audit_entity (entity_type, entity_id),
  KEY idx_audit_user (user_id, created_at),
  KEY idx_audit_created (created_at),
  KEY idx_audit_action (action, created_at),
  CONSTRAINT fk_audit_user FOREIGN KEY (user_id) REFERENCES users (id)
    ON DELETE SET NULL ON UPDATE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci
  COMMENT='Security and activity audit log';
