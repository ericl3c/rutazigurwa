BEGIN;

-- Enforce the Admin-selected repeat-target policy in the database as well
-- as in the application: ordinary targets may be assigned once; selected
-- targets may be assigned at most twice per round.
CREATE OR REPLACE FUNCTION enforce_draw_rules() RETURNS trigger AS $$
DECLARE
  p family_members;
  a family_members;
  target_draw_count INTEGER;
  target_limit INTEGER;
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
    IF p.gender = 'male' THEN
      RAISE EXCEPTION 'Male participants may draw only once';
    END IF;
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

  -- Serialize all assignments in a round to prevent concurrent requests
  -- from exceeding the selected target's repeat limit.
  PERFORM pg_advisory_xact_lock(741236, NEW.round_number);

  SELECT count(*)::int INTO target_draw_count
  FROM draws
  WHERE assigned_member_id = NEW.assigned_member_id
    AND round_number = NEW.round_number;

  IF EXISTS (
    SELECT 1 FROM repeat_match_permissions
    WHERE member_id = NEW.assigned_member_id
      AND round_number = NEW.round_number
  ) THEN
    target_limit := 2;
  ELSE
    target_limit := 1;
  END IF;

  IF target_draw_count >= target_limit THEN
    RAISE EXCEPTION 'This member has reached the allowed draw limit'
      USING ERRCODE = '23505';
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

UPDATE lottery_settings SET matching_mode='one_to_one' WHERE matching_mode <> 'one_to_one';

COMMIT;
