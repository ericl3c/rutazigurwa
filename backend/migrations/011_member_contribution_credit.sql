BEGIN;

ALTER TABLE season_contributions
  ADD COLUMN IF NOT EXISTS credit_applied NUMERIC(14,2) NOT NULL DEFAULT 0
  CHECK (credit_applied >= 0 AND credit_applied <= required_amount);

CREATE TABLE IF NOT EXISTS member_contribution_credit_balances (
  member_id INTEGER PRIMARY KEY REFERENCES family_members(id) ON DELETE CASCADE,
  available_amount NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (available_amount >= 0),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS member_contribution_credit_history (
  id BIGSERIAL PRIMARY KEY,
  member_id INTEGER NOT NULL REFERENCES family_members(id) ON DELETE CASCADE,
  source_season_id INTEGER REFERENCES seasons(id) ON DELETE SET NULL,
  target_season_id INTEGER REFERENCES seasons(id) ON DELETE SET NULL,
  source_payment_id BIGINT REFERENCES payments(id) ON DELETE SET NULL,
  entry_type VARCHAR(10) NOT NULL CHECK (entry_type IN ('earned','applied')),
  amount NUMERIC(14,2) NOT NULL CHECK (amount > 0),
  description TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_member_contribution_credit_history_member
  ON member_contribution_credit_history(member_id, created_at DESC);

COMMIT;
