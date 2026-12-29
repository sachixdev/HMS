-- ============================================================================
-- Migration 006: add PATIENT role for self-service live priority queue view.
-- Idempotent: uses INSERT IGNORE so re-running is safe.
-- ============================================================================

INSERT IGNORE INTO roles (name, description)
VALUES ('PATIENT', 'Patient self-service portal: view live priority queue and token display');
