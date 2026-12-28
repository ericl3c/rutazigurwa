BEGIN;

-- Lottery rule: every active participant draws once, always targeting an
-- active member of the opposite gender. When group sizes differ, the system
-- preselects repeat targets at lottery start; those targets may be assigned
-- twice. All existing draw history remains unchanged.
CREATE OR REPLACE FUNCTION enforce_draw_rules() RETURNS trigger AS $$
DECLARE
  p family_members;
  a family_members;
  target_draw_count INTEGER;
  target_limit INTEGER;
BEGIN
  SELECT * INTO p FROM family_members WHERE id = NEW.participant_id;
  SELECT * INTO a FROM family_members WHERE id = NEW.assigned_member_id;

  IF p.id IS NULL OR a.id IS NULL THEN
    RAISE EXCEPTION 'Both lottery members must exist';
  END IF;
  IF NEW.participant_id = NEW.assigned_member_id THEN
    RAISE EXCEPTION 'A member cannot draw themselves';
  END IF;
  IF p.gender = a.gender THEN
    RAISE EXCEPTION 'Draw must be between opposite genders';
  END IF;
  IF NOT p.is_active OR NOT a.is_active THEN
    RAISE EXCEPTION 'Both members must be active';
  END IF;
  IF NEW.draw_number <> 1 THEN
    RAISE EXCEPTION 'Each member may draw only once per round';
  END IF;
  IF EXISTS (
    SELECT 1 FROM draws
    WHERE participant_id = NEW.participant_id
      AND round_number = NEW.round_number
  ) THEN
    RAISE EXCEPTION 'This member has already drawn in this round'
      USING ERRCODE = '23505';
  END IF;

  -- Serialize target-capacity checks so simultaneous draws cannot exceed
  -- the repeat limit for a target.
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

COMMIT;
