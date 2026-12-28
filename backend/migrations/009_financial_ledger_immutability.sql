BEGIN;

-- Financial ledger rows are immutable. Corrections must be represented by
-- new, auditable adjustment/reversal entries rather than editing history.
CREATE OR REPLACE FUNCTION prevent_financial_ledger_mutation() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'Financial ledger entries are immutable; create an audited adjustment instead';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_financial_ledger_immutable
  BEFORE UPDATE OR DELETE ON financial_ledger
  FOR EACH ROW EXECUTE FUNCTION prevent_financial_ledger_mutation();

CREATE OR REPLACE FUNCTION prevent_season_transfer_mutation() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'Season transfer records are immutable';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_season_transfers_immutable
  BEFORE UPDATE OR DELETE ON season_transfers
  FOR EACH ROW EXECUTE FUNCTION prevent_season_transfer_mutation();

COMMIT;
