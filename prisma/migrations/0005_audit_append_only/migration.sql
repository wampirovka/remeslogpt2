-- Auditní stopa je append-only. Aplikace může číst a přidávat události,
-- ale nesmí historické záznamy měnit, mazat ani hromadně odstranit.
REVOKE UPDATE, DELETE, TRUNCATE ON audit_logs FROM remeslo_app;
GRANT SELECT, INSERT ON audit_logs TO remeslo_app;

CREATE OR REPLACE FUNCTION prevent_audit_log_mutation()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'Audit log is append-only; operation % is forbidden', TG_OP
    USING ERRCODE = '55000';
END;
$$;

DROP TRIGGER IF EXISTS audit_logs_no_mutation ON audit_logs;
CREATE TRIGGER audit_logs_no_mutation
  BEFORE UPDATE OR DELETE ON audit_logs
  FOR EACH ROW
  EXECUTE FUNCTION prevent_audit_log_mutation();

DROP TRIGGER IF EXISTS audit_logs_no_truncate ON audit_logs;
CREATE TRIGGER audit_logs_no_truncate
  BEFORE TRUNCATE ON audit_logs
  FOR EACH STATEMENT
  EXECUTE FUNCTION prevent_audit_log_mutation();

COMMENT ON FUNCTION prevent_audit_log_mutation() IS
  'Blocks UPDATE, DELETE and TRUNCATE on append-only audit_logs.';
