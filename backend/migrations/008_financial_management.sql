BEGIN;

CREATE TABLE financial_users (
  id SERIAL PRIMARY KEY,
  username VARCHAR(60) NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  role VARCHAR(30) NOT NULL CHECK (role IN ('financialist','expense_approver','auditor')),
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_by_admin INTEGER REFERENCES admins(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TRIGGER trg_financial_users_upd BEFORE UPDATE ON financial_users
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE seasons (
  id SERIAL PRIMARY KEY,
  name VARCHAR(100) NOT NULL UNIQUE,
  start_date DATE NOT NULL,
  end_date DATE NOT NULL,
  contribution_amount NUMERIC(14,2) NOT NULL CHECK (contribution_amount >= 0),
  opening_balance NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (opening_balance >= 0),
  status VARCHAR(15) NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft','active','closing','closed')),
  created_by_admin INTEGER REFERENCES admins(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  closed_at TIMESTAMPTZ,
  CHECK (end_date >= start_date)
);
CREATE UNIQUE INDEX uq_one_active_season ON seasons ((status)) WHERE status = 'active';

CREATE TABLE season_contributions (
  id SERIAL PRIMARY KEY,
  season_id INTEGER NOT NULL REFERENCES seasons(id),
  member_id INTEGER NOT NULL REFERENCES family_members(id),
  required_amount NUMERIC(14,2) NOT NULL CHECK (required_amount >= 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (season_id, member_id)
);

CREATE TABLE payments (
  id BIGSERIAL PRIMARY KEY,
  contribution_id INTEGER NOT NULL REFERENCES season_contributions(id),
  amount NUMERIC(14,2) NOT NULL CHECK (amount > 0),
  payment_method VARCHAR(20) NOT NULL CHECK (payment_method IN ('momo','bank','cash','other')),
  transaction_reference VARCHAR(120),
  comment TEXT,
  status VARCHAR(20) NOT NULL DEFAULT 'confirmed'
    CHECK (status IN ('confirmed','reversed')),
  recorded_by INTEGER REFERENCES financial_users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_payments_contribution ON payments(contribution_id, created_at DESC);

CREATE TABLE donors (
  id BIGSERIAL PRIMARY KEY,
  member_id INTEGER REFERENCES family_members(id) ON DELETE SET NULL,
  donor_type VARCHAR(15) NOT NULL CHECK (donor_type IN ('member','external')),
  full_name VARCHAR(120) NOT NULL,
  phone_number VARCHAR(30),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK ((donor_type = 'member' AND member_id IS NOT NULL) OR donor_type = 'external')
);

CREATE TABLE donations (
  id BIGSERIAL PRIMARY KEY,
  donor_id BIGINT NOT NULL REFERENCES donors(id),
  season_id INTEGER NOT NULL REFERENCES seasons(id),
  amount NUMERIC(14,2) NOT NULL CHECK (amount > 0),
  payment_method VARCHAR(20) NOT NULL CHECK (payment_method IN ('momo','bank','cash','other')),
  transaction_reference VARCHAR(120),
  comment TEXT,
  status VARCHAR(20) NOT NULL DEFAULT 'confirmed'
    CHECK (status IN ('confirmed','reversed')),
  recorded_by INTEGER REFERENCES financial_users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE expense_categories (
  id SERIAL PRIMARY KEY,
  name VARCHAR(80) NOT NULL UNIQUE,
  is_active BOOLEAN NOT NULL DEFAULT TRUE
);

CREATE TABLE expenses (
  id BIGSERIAL PRIMARY KEY,
  season_id INTEGER NOT NULL REFERENCES seasons(id),
  category_id INTEGER REFERENCES expense_categories(id),
  title VARCHAR(150) NOT NULL,
  purpose TEXT NOT NULL,
  expense_amount NUMERIC(14,2) NOT NULL CHECK (expense_amount > 0),
  transaction_charge NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (transaction_charge >= 0),
  total_amount_deducted NUMERIC(14,2) GENERATED ALWAYS AS (expense_amount + transaction_charge) STORED,
  payment_method VARCHAR(20) NOT NULL CHECK (payment_method IN ('momo','bank','cash','other')),
  transaction_reference VARCHAR(120),
  comment TEXT,
  receipt_url TEXT,
  status VARCHAR(25) NOT NULL DEFAULT 'pending_approval'
    CHECK (status IN ('pending_approval','approved','rejected','paid')),
  recorded_by INTEGER REFERENCES financial_users(id) ON DELETE SET NULL,
  approved_by INTEGER REFERENCES financial_users(id) ON DELETE SET NULL,
  approved_at TIMESTAMPTZ,
  rejection_reason TEXT,
  paid_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_expenses_status ON expenses(status, created_at DESC);
CREATE TRIGGER trg_expenses_upd BEFORE UPDATE ON expenses
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE financial_ledger (
  id BIGSERIAL PRIMARY KEY,
  season_id INTEGER NOT NULL REFERENCES seasons(id),
  transaction_type VARCHAR(30) NOT NULL CHECK (transaction_type IN (
    'opening_balance','contribution','donation','expense','transaction_charge','adjustment'
  )),
  direction VARCHAR(6) NOT NULL CHECK (direction IN ('credit','debit')),
  amount NUMERIC(14,2) NOT NULL CHECK (amount > 0),
  source_type VARCHAR(30) NOT NULL,
  source_id BIGINT NOT NULL,
  description TEXT,
  recorded_by INTEGER REFERENCES financial_users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (season_id, transaction_type, source_type, source_id)
);
CREATE INDEX idx_financial_ledger_season_date ON financial_ledger(season_id, created_at DESC);

CREATE TABLE season_transfers (
  id BIGSERIAL PRIMARY KEY,
  from_season_id INTEGER NOT NULL UNIQUE REFERENCES seasons(id),
  to_season_id INTEGER NOT NULL UNIQUE REFERENCES seasons(id),
  amount NUMERIC(14,2) NOT NULL CHECK (amount >= 0),
  transferred_by_admin INTEGER REFERENCES admins(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (from_season_id <> to_season_id)
);

CREATE TABLE financial_audit_logs (
  id BIGSERIAL PRIMARY KEY,
  actor_user_id INTEGER REFERENCES financial_users(id) ON DELETE SET NULL,
  actor_role VARCHAR(30) NOT NULL,
  action VARCHAR(80) NOT NULL,
  entity_type VARCHAR(50) NOT NULL,
  entity_id VARCHAR(80),
  details JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_financial_audit_created ON financial_audit_logs(created_at DESC);

INSERT INTO expense_categories(name) VALUES
  ('Transport'), ('Food'), ('Venue'), ('Communication'), ('Supplies'), ('Other')
ON CONFLICT (name) DO NOTHING;

COMMIT;
