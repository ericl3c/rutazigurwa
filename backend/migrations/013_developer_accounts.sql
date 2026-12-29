BEGIN;

CREATE TABLE developers (
  id SERIAL PRIMARY KEY,
  email VARCHAR(254) NOT NULL,
  email_normalized VARCHAR(254) NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (length(email_normalized) > 2)
);

CREATE TABLE developer_audit_logs (
  id BIGSERIAL PRIMARY KEY,
  developer_id INTEGER REFERENCES developers(id) ON DELETE SET NULL,
  developer_email VARCHAR(254) NOT NULL,
  effective_role VARCHAR(30),
  action VARCHAR(80) NOT NULL,
  request_method VARCHAR(10),
  request_path TEXT,
  details JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_developer_audit_created ON developer_audit_logs(created_at DESC);

-- Keep Developer financial identities distinct from financial staff IDs.
ALTER TABLE expenses
  ADD COLUMN recorded_by_developer_id INTEGER REFERENCES developers(id) ON DELETE SET NULL,
  ADD COLUMN approved_by_developer_id INTEGER REFERENCES developers(id) ON DELETE SET NULL;

COMMIT;
