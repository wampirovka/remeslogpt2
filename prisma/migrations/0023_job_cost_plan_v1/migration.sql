-- Job cost plans: editable drafts and immutable published snapshots.
CREATE TYPE "JobCostPlanStatus" AS ENUM ('draft', 'published');

CREATE TABLE job_cost_plans (
  id uuid PRIMARY KEY,
  company_id uuid NOT NULL,
  job_id uuid NOT NULL,
  created_by uuid NOT NULL,
  created_at timestamptz(3) NOT NULL DEFAULT now(),
  CONSTRAINT job_cost_plans_company_id_id_uq UNIQUE (company_id, id),
  CONSTRAINT job_cost_plans_company_job_uq UNIQUE (company_id, job_id),
  CONSTRAINT job_cost_plans_job_fk FOREIGN KEY (company_id, job_id)
    REFERENCES jobs(company_id, id) ON DELETE RESTRICT,
  CONSTRAINT job_cost_plans_creator_fk FOREIGN KEY (company_id, created_by)
    REFERENCES memberships(company_id, id) ON DELETE RESTRICT
);

CREATE TABLE job_cost_plan_versions (
  id uuid PRIMARY KEY,
  company_id uuid NOT NULL,
  plan_id uuid NOT NULL,
  version_number integer NOT NULL CHECK (version_number > 0),
  status "JobCostPlanStatus" NOT NULL DEFAULT 'draft',
  title varchar(200) NOT NULL DEFAULT 'Rozpočet zakázky',
  reason varchar(900),
  created_by uuid NOT NULL,
  created_at timestamptz(3) NOT NULL DEFAULT now(),
  published_by uuid,
  published_at timestamptz(3),
  CONSTRAINT job_cost_plan_versions_company_id_id_uq UNIQUE (company_id, id),
  CONSTRAINT job_cost_plan_versions_plan_version_uq UNIQUE (company_id, plan_id, version_number),
  CONSTRAINT job_cost_plan_versions_plan_fk FOREIGN KEY (company_id, plan_id)
    REFERENCES job_cost_plans(company_id, id) ON DELETE RESTRICT,
  CONSTRAINT job_cost_plan_versions_creator_fk FOREIGN KEY (company_id, created_by)
    REFERENCES memberships(company_id, id) ON DELETE RESTRICT,
  CONSTRAINT job_cost_plan_versions_publisher_fk FOREIGN KEY (company_id, published_by)
    REFERENCES memberships(company_id, id) ON DELETE RESTRICT,
  CONSTRAINT job_cost_plan_versions_publish_state_chk CHECK (
    (status = 'draft' AND published_by IS NULL AND published_at IS NULL)
    OR (status = 'published' AND published_by IS NOT NULL AND published_at IS NOT NULL)
  )
);

CREATE TABLE job_cost_plan_items (
  id uuid PRIMARY KEY,
  company_id uuid NOT NULL,
  version_id uuid NOT NULL,
  category varchar(32) NOT NULL CHECK (category IN ('material','labor','subcontract','transport','other')),
  description varchar(500) NOT NULL,
  quantity numeric(14,3) NOT NULL CHECK (quantity > 0),
  unit varchar(20),
  unit_cost_czk numeric(14,2) NOT NULL CHECK (unit_cost_czk >= 0),
  sort_order integer NOT NULL DEFAULT 0,
  created_at timestamptz(3) NOT NULL DEFAULT now(),
  CONSTRAINT job_cost_plan_items_company_id_id_uq UNIQUE (company_id, id),
  CONSTRAINT job_cost_plan_items_version_fk FOREIGN KEY (company_id, version_id)
    REFERENCES job_cost_plan_versions(company_id, id) ON DELETE RESTRICT
);

CREATE INDEX job_cost_plan_versions_lookup_idx
  ON job_cost_plan_versions(company_id, plan_id, version_number DESC);
CREATE UNIQUE INDEX job_cost_plan_one_draft_per_plan_uq
  ON job_cost_plan_versions(company_id, plan_id) WHERE status = 'draft';
CREATE INDEX job_cost_plan_items_version_idx
  ON job_cost_plan_items(company_id, version_id, sort_order);

ALTER TABLE job_cost_plans ENABLE ROW LEVEL SECURITY;
ALTER TABLE job_cost_plans FORCE ROW LEVEL SECURITY;
ALTER TABLE job_cost_plan_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE job_cost_plan_versions FORCE ROW LEVEL SECURITY;
ALTER TABLE job_cost_plan_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE job_cost_plan_items FORCE ROW LEVEL SECURITY;

CREATE POLICY tenant ON job_cost_plans USING (company_id = app_company()) WITH CHECK (company_id = app_company());
CREATE POLICY tenant ON job_cost_plan_versions USING (company_id = app_company()) WITH CHECK (company_id = app_company());
CREATE POLICY tenant ON job_cost_plan_items USING (company_id = app_company()) WITH CHECK (company_id = app_company());

REVOKE ALL ON job_cost_plans, job_cost_plan_versions, job_cost_plan_items FROM remeslo_app;
GRANT SELECT, INSERT ON job_cost_plans TO remeslo_app;
GRANT SELECT, INSERT, UPDATE ON job_cost_plan_versions TO remeslo_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON job_cost_plan_items TO remeslo_app;

CREATE FUNCTION guard_job_cost_plan_version_mutation()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.status = 'published' THEN
    RAISE EXCEPTION 'Published job cost plan versions are immutable.' USING ERRCODE = '55000';
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER job_cost_plan_versions_guard
  BEFORE UPDATE OR DELETE ON job_cost_plan_versions
  FOR EACH ROW EXECUTE FUNCTION guard_job_cost_plan_version_mutation();

CREATE FUNCTION guard_job_cost_plan_item_mutation()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  target_version uuid;
  target_company uuid;
  target_status "JobCostPlanStatus";
BEGIN
  target_version := CASE WHEN TG_OP = 'DELETE' THEN OLD.version_id ELSE NEW.version_id END;
  target_company := CASE WHEN TG_OP = 'DELETE' THEN OLD.company_id ELSE NEW.company_id END;
  SELECT status INTO target_status FROM job_cost_plan_versions
  WHERE company_id = target_company AND id = target_version
  FOR UPDATE;
  IF target_status = 'published' THEN
    RAISE EXCEPTION 'Items in a published job cost plan version are immutable.' USING ERRCODE = '55000';
  END IF;
  IF TG_OP = 'UPDATE' AND (OLD.company_id IS DISTINCT FROM NEW.company_id OR OLD.version_id IS DISTINCT FROM NEW.version_id) THEN
    SELECT status INTO target_status FROM job_cost_plan_versions
    WHERE company_id = OLD.company_id AND id = OLD.version_id
    FOR UPDATE;
    IF target_status = 'published' THEN
      RAISE EXCEPTION 'Items cannot be moved out of a published job cost plan version.' USING ERRCODE = '55000';
    END IF;
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER job_cost_plan_items_guard
  BEFORE INSERT OR UPDATE OR DELETE ON job_cost_plan_items
  FOR EACH ROW EXECUTE FUNCTION guard_job_cost_plan_item_mutation();

INSERT INTO permissions(code, description) VALUES
  ('jobs.cost_plan.view', 'Zobrazení interního rozpočtu a nákladů zakázky'),
  ('jobs.cost_plan.manage', 'Úprava a publikace interního rozpočtu zakázky')
ON CONFLICT (code) DO NOTHING;

-- OWNER/ADMIN are handled by the server wildcard. MANAGER receives explicit plan access.
INSERT INTO role_permissions(company_id, role_id, permission_code)
SELECT r.company_id, r.id, p.code
FROM roles r CROSS JOIN permissions p
WHERE r.system_key = 'MANAGER'
  AND p.code IN ('jobs.cost_plan.view', 'jobs.cost_plan.manage')
ON CONFLICT DO NOTHING;
