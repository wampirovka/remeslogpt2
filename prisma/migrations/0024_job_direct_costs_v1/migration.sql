-- Append-only actual direct costs for subcontracting, transport and other job expenses.
CREATE TABLE job_direct_costs (
  id uuid PRIMARY KEY,
  company_id uuid NOT NULL,
  job_id uuid NOT NULL,
  category varchar(32) NOT NULL CHECK (category IN ('subcontract','transport','other')),
  description varchar(500) NOT NULL,
  occurred_on date NOT NULL,
  amount_czk numeric(14,2) NOT NULL CHECK (amount_czk > 0),
  supplier_name varchar(200),
  note varchar(2000),
  source_type varchar(32) NOT NULL DEFAULT 'manual'
    CHECK (source_type IN ('manual','purchase_allocation')),
  source_allocation_id uuid,
  created_by uuid NOT NULL,
  created_at timestamptz(3) NOT NULL DEFAULT now(),
  voided_at timestamptz(3),
  voided_by uuid,
  void_reason varchar(900),
  CONSTRAINT job_direct_costs_company_id_id_uq UNIQUE (company_id,id),
  CONSTRAINT job_direct_costs_company_fk FOREIGN KEY (company_id)
    REFERENCES companies(id) ON DELETE RESTRICT,
  CONSTRAINT job_direct_costs_job_fk FOREIGN KEY (company_id,job_id)
    REFERENCES jobs(company_id,id) ON DELETE RESTRICT,
  CONSTRAINT job_direct_costs_creator_fk FOREIGN KEY (company_id,created_by)
    REFERENCES memberships(company_id,id) ON DELETE RESTRICT,
  CONSTRAINT job_direct_costs_voider_fk FOREIGN KEY (company_id,voided_by)
    REFERENCES memberships(company_id,id) ON DELETE RESTRICT,
  CONSTRAINT job_direct_costs_allocation_fk FOREIGN KEY (company_id,source_allocation_id)
    REFERENCES purchase_item_allocations(company_id,id) ON DELETE RESTRICT,
  CONSTRAINT job_direct_costs_source_chk CHECK (
    (source_type='manual' AND source_allocation_id IS NULL)
    OR (source_type='purchase_allocation' AND source_allocation_id IS NOT NULL)
  ),
  CONSTRAINT job_direct_costs_void_state_chk CHECK (
    (voided_at IS NULL AND voided_by IS NULL AND void_reason IS NULL)
    OR (voided_at IS NOT NULL AND voided_by IS NOT NULL AND void_reason IS NOT NULL AND length(trim(void_reason)) >= 5)
  )
);
CREATE UNIQUE INDEX job_direct_costs_allocation_uq
  ON job_direct_costs(company_id,source_allocation_id)
  WHERE source_allocation_id IS NOT NULL;
CREATE INDEX job_direct_costs_job_date_idx
  ON job_direct_costs(company_id,job_id,occurred_on DESC,created_at DESC);

ALTER TABLE job_direct_costs ENABLE ROW LEVEL SECURITY;
ALTER TABLE job_direct_costs FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON job_direct_costs
  USING (company_id=app_company()) WITH CHECK (company_id=app_company());
REVOKE ALL ON job_direct_costs FROM remeslo_app;
GRANT SELECT,INSERT,UPDATE ON job_direct_costs TO remeslo_app;

CREATE FUNCTION guard_job_direct_cost_mutation()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  allocation_job uuid;
  allocation_amount numeric(14,2);
BEGIN
  IF TG_OP='DELETE' THEN
    RAISE EXCEPTION 'Job direct costs are append-only; void the record instead.' USING ERRCODE='55000';
  END IF;
  IF TG_OP='INSERT' THEN
    IF NEW.source_type='purchase_allocation' THEN
      SELECT job_id,amount INTO allocation_job,allocation_amount
      FROM purchase_item_allocations
      WHERE company_id=NEW.company_id AND id=NEW.source_allocation_id;
      IF NOT FOUND OR allocation_job<>NEW.job_id OR allocation_amount<>NEW.amount_czk THEN
        RAISE EXCEPTION 'Purchase allocation source must match the job and exact allocated amount.' USING ERRCODE='23514';
      END IF;
    END IF;
    RETURN NEW;
  END IF;
  IF ROW(NEW.id,NEW.company_id,NEW.job_id,NEW.category,NEW.description,NEW.occurred_on,
         NEW.amount_czk,NEW.supplier_name,NEW.note,NEW.source_type,NEW.source_allocation_id,
         NEW.created_by,NEW.created_at)
     IS DISTINCT FROM
     ROW(OLD.id,OLD.company_id,OLD.job_id,OLD.category,OLD.description,OLD.occurred_on,
         OLD.amount_czk,OLD.supplier_name,OLD.note,OLD.source_type,OLD.source_allocation_id,
         OLD.created_by,OLD.created_at) THEN
    RAISE EXCEPTION 'Job direct cost details are immutable; create a correcting record.' USING ERRCODE='55000';
  END IF;
  IF OLD.voided_at IS NOT NULL OR NEW.voided_at IS NULL OR NEW.voided_by IS NULL OR COALESCE(length(trim(NEW.void_reason)),0)<5 THEN
    RAISE EXCEPTION 'A direct cost can only be voided once with an author and reason.' USING ERRCODE='55000';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER job_direct_costs_guard
BEFORE INSERT OR UPDATE OR DELETE ON job_direct_costs
FOR EACH ROW EXECUTE FUNCTION guard_job_direct_cost_mutation();
