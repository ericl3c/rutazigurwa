BEGIN;

ALTER TABLE expenses
  ADD COLUMN IF NOT EXISTS approved_by_admin_id INTEGER REFERENCES admins(id);

CREATE INDEX IF NOT EXISTS idx_expenses_approved_by_admin
  ON expenses(approved_by_admin_id)
  WHERE approved_by_admin_id IS NOT NULL;

COMMIT;
