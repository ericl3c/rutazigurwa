BEGIN;

ALTER TABLE draws
  ADD COLUMN draw_number SMALLINT NOT NULL DEFAULT 1
  CHECK (draw_number IN (1, 2));
DROP INDEX IF EXISTS uq_draws_participant_round;
CREATE UNIQUE INDEX uq_draws_participant_round
  ON draws (round_number, participant_id, draw_number);

ALTER TABLE audit_logs
  ADD COLUMN details JSONB NOT NULL DEFAULT '{}'::jsonb;

CREATE TABLE extra_vote_permissions (
  member_id    INTEGER NOT NULL REFERENCES family_members(id) ON DELETE CASCADE,
  round_number INTEGER NOT NULL CHECK (round_number >= 1),
  gender       VARCHAR(10) NOT NULL CHECK (gender IN ('male', 'female')),
  granted_by   INTEGER REFERENCES admins(id) ON DELETE SET NULL,
  granted_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  used_at      TIMESTAMPTZ,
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
  RETURN NEW;
END; $$ LANGUAGE plpgsql;npm warn Unknown env config "cache-dir". This will stop working in the next major version of npm. See `npm help npmrc` for supported config options.
> family-lottery-frontend@1.0.0 build
> node ./node_modules/react-scripts/bin/react-scripts.js build
(node:73) [DEP0176] DeprecationWarning: fs.F_OK is deprecated, use fs.constants.F_OK instead
(Use `node --trace-deprecation ...` to show where the warning was created)
Creating an optimized production build...
Treating warnings as errors because process.env.CI = true.
Most CI servers set it automatically.
Failed to compile.
[eslint] 
src/pages/LotteryControl.js
  Line 75:62:   Unexpected mix of '||' and '&&'. Use parentheses to clarify the intended order of operations  no-mixed-operators
  Line 75:147:  Unexpected mix of '||' and '&&'. Use parentheses to clarify the intended order of operations  no-mixed-operators
Error: [BUILD_UTILS_SPAWN_1] Command "npm run build" exited with 1


COMMIT;
