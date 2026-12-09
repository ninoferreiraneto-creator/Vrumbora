-- Append-only audit log: any UPDATE or DELETE raises an error.
CREATE OR REPLACE FUNCTION forbid_mutation() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'Table % is append-only', TG_TABLE_NAME USING ERRCODE = 'insufficient_privilege';
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER audit_logs_append_only
  BEFORE UPDATE OR DELETE ON audit_logs
  FOR EACH ROW EXECUTE FUNCTION forbid_mutation();
--> statement-breakpoint
-- Reference data required by application code (not country-specific).
INSERT INTO roles (code, description) VALUES
  ('PASSENGER', 'Can request rides. Granted to every account at sign-up.'),
  ('DRIVER', 'Can operate in Driver Mode. Granted only on administrator approval.')
ON CONFLICT (code) DO NOTHING;
