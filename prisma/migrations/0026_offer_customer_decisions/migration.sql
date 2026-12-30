-- Customer decisions on an exact published offer version.
-- Writes remain unavailable to the company app role until the dedicated portal DB context is implemented.
CREATE TYPE "OfferDecisionType" AS ENUM ('accepted','rejected');

CREATE TABLE offer_decisions (
  id uuid PRIMARY KEY,
  company_id uuid NOT NULL,
  offer_id uuid NOT NULL,
  offer_version_id uuid NOT NULL,
  customer_portal_identity_id uuid NOT NULL,
  decision "OfferDecisionType" NOT NULL,
  comment varchar(2000),
  decided_at timestamptz(3) NOT NULL DEFAULT now(),
  CONSTRAINT offer_decisions_company_id_id_uq UNIQUE(company_id,id),
  CONSTRAINT offer_decisions_version_once_uq UNIQUE(company_id,offer_version_id),
  CONSTRAINT offer_decisions_offer_fk FOREIGN KEY(company_id,offer_id)
    REFERENCES offers(company_id,id) ON DELETE RESTRICT,
  CONSTRAINT offer_decisions_version_fk FOREIGN KEY(company_id,offer_version_id)
    REFERENCES offer_versions(company_id,id) ON DELETE RESTRICT,
  CONSTRAINT offer_decisions_identity_fk FOREIGN KEY(company_id,customer_portal_identity_id)
    REFERENCES customer_portal_identities(company_id,id) ON DELETE RESTRICT
);

CREATE INDEX offer_decisions_offer_idx ON offer_decisions(company_id,offer_id,decided_at DESC);
CREATE INDEX offer_decisions_identity_idx ON offer_decisions(company_id,customer_portal_identity_id,decided_at DESC);

ALTER TABLE offer_decisions ENABLE ROW LEVEL SECURITY;
ALTER TABLE offer_decisions FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON offer_decisions
  USING(company_id=app_company()) WITH CHECK(company_id=app_company());

REVOKE ALL ON offer_decisions FROM remeslo_app;
GRANT SELECT ON offer_decisions TO remeslo_app;

CREATE FUNCTION guard_offer_decision_insert()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  target_customer uuid;
  identity_customer uuid;
  version_status "OfferVersionStatus";
  latest_version uuid;
  valid_until_date date;
BEGIN
  SELECT j.customer_id INTO target_customer
    FROM offers o JOIN jobs j
      ON j.company_id=o.company_id AND j.id=o.job_id
    WHERE o.company_id=NEW.company_id AND o.id=NEW.offer_id
    FOR UPDATE OF o;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Offer not found.' USING ERRCODE='23503';
  END IF;

  SELECT customer_id INTO identity_customer
    FROM customer_portal_identities
    WHERE company_id=NEW.company_id AND id=NEW.customer_portal_identity_id
      AND status='active'
    FOR SHARE;
  IF NOT FOUND OR identity_customer<>target_customer THEN
    RAISE EXCEPTION 'Portal identity is not active for this offer customer.' USING ERRCODE='42501';
  END IF;

  SELECT status,valid_until INTO version_status,valid_until_date
    FROM offer_versions
    WHERE company_id=NEW.company_id AND id=NEW.offer_version_id
      AND offer_id=NEW.offer_id
    FOR SHARE;
  IF NOT FOUND OR version_status<>'published' THEN
    RAISE EXCEPTION 'Only a published version can receive a decision.' USING ERRCODE='55000';
  END IF;

  SELECT id INTO latest_version
    FROM offer_versions
    WHERE company_id=NEW.company_id AND offer_id=NEW.offer_id
      AND status='published'
    ORDER BY version_number DESC LIMIT 1;
  IF latest_version IS DISTINCT FROM NEW.offer_version_id THEN
    RAISE EXCEPTION 'Decision must target the latest published version.' USING ERRCODE='55000';
  END IF;
  IF valid_until_date IS NOT NULL AND valid_until_date < CURRENT_DATE THEN
    RAISE EXCEPTION 'Offer has expired.' USING ERRCODE='55000';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER offer_decisions_insert_guard
BEFORE INSERT ON offer_decisions FOR EACH ROW
EXECUTE FUNCTION guard_offer_decision_insert();

CREATE FUNCTION prevent_offer_decision_mutation()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Offer decisions are append-only.' USING ERRCODE='55000';
END;
$$;
CREATE TRIGGER offer_decisions_append_only
BEFORE UPDATE OR DELETE ON offer_decisions FOR EACH ROW
EXECUTE FUNCTION prevent_offer_decision_mutation();
