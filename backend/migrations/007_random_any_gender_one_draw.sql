BEGIN;

-- New lottery rule: random matching across all genders, one draw per person,
-- one assignment per target, and no self-assignment. Existing draw history
-- is intentionally preserved.
CREATE OR REPLACE FUNCTION enforce_draw_rules() RETURNS trigger AS $$
DECLARE
  p family_members;
  a family_members;
  target_draw_count INTEGER;
BEGIN
  SELECT * INTO p FROM family_members WHERE id = NEW.participant_id;
  SELECT * INTO a FROM family_members WHERE id = NEW.assigned_member_id;

  IF p.id IS NULL OR a.id IS NULL THEN
    RAISE EXCEPTION 'Both lottery members must exist';
  END IF;
  IF NEW.participant_id = NEW.assigned_member_id THEN
    RAISE EXCEPTION 'A member cannot draw themselves';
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

  PERFORM pg_advisory_xact_lock(741236, NEW.round_number);

  SELECT count(*)::int INTO target_draw_count
  FROM draws
  WHERE assigned_member_id = NEW.assigned_member_id
    AND round_number = NEW.round_number;

  IF target_draw_count >= 1 THEN
    RAISE EXCEPTION 'This member has already been drawn in this round'
      USING ERRCODE = '23505';
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

COMMIT;
