BEGIN;

DROP INDEX IF EXISTS uq_draws_assigned_one_to_one_round;

CREATE TABLE repeat_match_permissions (
  member_id    INTEGER NOT NULL REFERENCES family_members(id) ON DELETE CASCADE,
  round_number INTEGER NOT NULL CHECK (round_number >= 1),
  granted_by   INTEGER REFERENCES admins(id) ON DELETE SET NULL,
  granted_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (member_id, round_number)
);

CREATE OR REPLACE FUNCTION enforce_draw_rules() RETURNS trigger AS $$
DECLARE p family_members; a family_members;
BEGIN
  SELECT * INTO p FROM family_members WHERE id = NEW.participant_id;
  SELECT * INTO a FROM family_members WHERE id = NEW.assigned_member_id;
  IF p.gender = a.gender THEN
    RAISE EXCEPTION 'Draw must be between opposite genders';
  END IF;
  IF NOT p.is_active OR NOT a.is_active THEN
    RAISE EXCEPTION 'Both members must be active';
  END IF;
  IF NEW.draw_number = 2 THEN
    IF NOT EXISTS (
      SELECT 1 FROM draws
      WHERE participant_id = NEW.participant_id
        AND round_number = NEW.round_number
        AND draw_number = 1
    ) THEN
      RAISE EXCEPTION 'An extra draw requires a first draw';
    END IF;
    UPDATE extra_vote_permissions
    SET used_at = now()
    WHERE member_id = NEW.participant_id
      AND round_number = NEW.round_number
      AND gender = p.gender
      AND used_at IS NULL;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'An unused extra vote permission is required';
    END IF;
  END IF;

  IF NEW.matching_mode = 'one_to_one' THEN
    -- Serialize assignment checks within a round so concurrent draws cannot
    -- assign the same unapproved target twice.
    PERFORM pg_advisory_xact_lock(741236, NEW.round_number);
    IF NOT EXISTS (
      SELECT 1 FROM repeat_match_permissions
      WHERE member_id = NEW.assigned_member_id
        AND round_number = NEW.round_number
    ) AND EXISTS (
      SELECT 1 FROM draws
      WHERE assigned_member_id = NEW.assigned_member_id
        AND round_number = NEW.round_number
    ) THEN
      RAISE EXCEPTION 'This member has already been drawn' USING ERRCODE = '23505';
    END IF;
  END IF;
  RETURN NEW;
END; $$ LANGUAGE plpgsql;

COMMIT;
