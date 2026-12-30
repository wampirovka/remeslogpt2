-- Interní ocenění práce. Sazby jsou efektivně datované a append-only.
ALTER TABLE work_logs
  ADD COLUMN net_minutes_snapshot integer,
  ADD COLUMN hourly_rate_snapshot_czk numeric(12,2),
  ADD COLUMN labor_cost_snapshot_czk numeric(14,2),
  ADD COLUMN cost_calculated_at timestamptz(3);

ALTER TABLE work_logs ADD CONSTRAINT work_logs_labor_cost_snapshot_chk CHECK (
  (net_minutes_snapshot IS NULL OR net_minutes_snapshot >= 0)
  AND (hourly_rate_snapshot_czk IS NULL OR hourly_rate_snapshot_czk >= 0)
  AND (labor_cost_snapshot_czk IS NULL OR labor_cost_snapshot_czk >= 0)
  AND (cost_calculated_at IS NULL OR net_minutes_snapshot IS NOT NULL)
);

CREATE TABLE labor_cost_rates (
  id uuid PRIMARY KEY,
  company_id uuid NOT NULL REFERENCES companies(id) ON DELETE RESTRICT,
  membership_id uuid,
  effective_from timestamptz(3) NOT NULL,
  hourly_rate_czk numeric(12,2) NOT NULL CHECK (hourly_rate_czk >= 0),
  created_by uuid NOT NULL,
  created_at timestamptz(3) NOT NULL DEFAULT now(),
  CONSTRAINT labor_cost_rates_company_id_id_uq UNIQUE (company_id, id),
  CONSTRAINT labor_cost_rates_membership_fk FOREIGN KEY (company_id, membership_id)
    REFERENCES memberships(company_id, id) ON DELETE RESTRICT,
  CONSTRAINT labor_cost_rates_creator_fk FOREIGN KEY (company_id, created_by)
    REFERENCES memberships(company_id, id) ON DELETE RESTRICT
);
CREATE UNIQUE INDEX labor_cost_rates_company_effective_uq
  ON labor_cost_rates(company_id, effective_from) WHERE membership_id IS NULL;
CREATE UNIQUE INDEX labor_cost_rates_member_effective_uq
  ON labor_cost_rates(company_id, membership_id, effective_from) WHERE membership_id IS NOT NULL;
CREATE INDEX labor_cost_rates_lookup_idx
  ON labor_cost_rates(company_id, membership_id, effective_from DESC);
CREATE INDEX labor_cost_rates_company_id_effective_from_idx
  ON labor_cost_rates(company_id, effective_from);

ALTER TABLE labor_cost_rates ENABLE ROW LEVEL SECURITY;
ALTER TABLE labor_cost_rates FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON labor_cost_rates
  USING (company_id = app_company())
  WITH CHECK (company_id = app_company());
REVOKE ALL ON labor_cost_rates FROM remeslo_app;
GRANT SELECT, INSERT ON labor_cost_rates TO remeslo_app;

CREATE FUNCTION prevent_labor_cost_rate_mutation()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Labor cost rates are append-only; create a new effective-dated rate.'
    USING ERRCODE = '55000';
END;
$$;
CREATE TRIGGER labor_cost_rates_no_mutation
  BEFORE UPDATE OR DELETE ON labor_cost_rates
  FOR EACH ROW EXECUTE FUNCTION prevent_labor_cost_rate_mutation();
CREATE TRIGGER labor_cost_rates_no_truncate
  BEFORE TRUNCATE ON labor_cost_rates
  FOR EACH STATEMENT EXECUTE FUNCTION prevent_labor_cost_rate_mutation();

CREATE FUNCTION protect_approved_worklog_cost_snapshot()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.status = 'approved' AND (
    NEW.net_minutes_snapshot IS DISTINCT FROM OLD.net_minutes_snapshot OR
    NEW.hourly_rate_snapshot_czk IS DISTINCT FROM OLD.hourly_rate_snapshot_czk OR
    NEW.labor_cost_snapshot_czk IS DISTINCT FROM OLD.labor_cost_snapshot_czk OR
    NEW.cost_calculated_at IS DISTINCT FROM OLD.cost_calculated_at
  ) THEN
    RAISE EXCEPTION 'Approved work log cost snapshots are immutable.' USING ERRCODE = '55000';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER work_logs_cost_snapshot_immutable
  BEFORE UPDATE ON work_logs
  FOR EACH ROW EXECUTE FUNCTION protect_approved_worklog_cost_snapshot();
