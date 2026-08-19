CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE TABLE IF NOT EXISTS calculator_document (
  document_id text PRIMARY KEY DEFAULT 'current',
  version bigint NOT NULL DEFAULT 0,
  storage jsonb NOT NULL DEFAULT '{}'::jsonb,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS calculator_import (
  snapshot_sha256 text PRIMARY KEY,
  imported_at timestamptz NOT NULL DEFAULT now(),
  imported_by text NOT NULL
);
CREATE TABLE IF NOT EXISTS calculator_audit (
  event_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  happened_at timestamptz NOT NULL DEFAULT now(),
  actor text NOT NULL,
  action text NOT NULL,
  document_version bigint,
  payload_sha256 text
);
