-- Offers V1: tenant-scoped offer headers, editable drafts and immutable published versions.
CREATE TYPE "OfferStatus" AS ENUM ('draft','sent','accepted','rejected','expired','withdrawn');
CREATE TYPE "OfferVersionStatus" AS ENUM ('draft','published');

CREATE TABLE offers (
  id uuid PRIMARY KEY,
  company_id uuid NOT NULL,
  job_id uuid NOT NULL,
  offer_number varchar(40) NOT NULL,
  status "OfferStatus" NOT NULL DEFAULT 'draft',
  created_by uuid NOT NULL,
  created_at timestamptz(3) NOT NULL DEFAULT now(),
  updated_at timestamptz(3) NOT NULL DEFAULT now(),
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  CONSTRAINT offers_company_id_id_uq UNIQUE(company_id,id),
  CONSTRAINT offers_number_uq UNIQUE(company_id,offer_number),
  CONSTRAINT offers_company_fk FOREIGN KEY(company_id) REFERENCES companies(id) ON DELETE RESTRICT,
  CONSTRAINT offers_job_fk FOREIGN KEY(company_id,job_id) REFERENCES jobs(company_id,id) ON DELETE RESTRICT,
  CONSTRAINT offers_creator_fk FOREIGN KEY(company_id,created_by) REFERENCES memberships(company_id,id) ON DELETE RESTRICT
);
CREATE INDEX offers_job_created_idx ON offers(company_id,job_id,created_at DESC);

CREATE TABLE offer_versions (
  id uuid PRIMARY KEY,
  company_id uuid NOT NULL,
  offer_id uuid NOT NULL,
  version_number integer NOT NULL CHECK(version_number > 0),
  status "OfferVersionStatus" NOT NULL DEFAULT 'draft',
  title varchar(200) NOT NULL,
  scope_description varchar(5000),
  issued_on date NOT NULL,
  valid_until date,
  currency char(3) NOT NULL DEFAULT 'CZK' CHECK(currency='CZK'),
  subtotal numeric(14,2) NOT NULL DEFAULT 0 CHECK(subtotal >= 0),
  discount_total numeric(14,2) NOT NULL DEFAULT 0 CHECK(discount_total >= 0),
  total numeric(14,2) NOT NULL DEFAULT 0 CHECK(total >= 0),
  payment_terms varchar(2000),
  delivery_terms varchar(2000),
  note varchar(2000),
  customer_snapshot jsonb NOT NULL,
  company_snapshot jsonb NOT NULL,
  created_by uuid NOT NULL,
  created_at timestamptz(3) NOT NULL DEFAULT now(),
  published_by uuid,
  published_at timestamptz(3),
  CONSTRAINT offer_versions_company_id_id_uq UNIQUE(company_id,id),
  CONSTRAINT offer_versions_number_uq UNIQUE(company_id,offer_id,version_number),
  CONSTRAINT offer_versions_offer_fk FOREIGN KEY(company_id,offer_id) REFERENCES offers(company_id,id) ON DELETE RESTRICT,
  CONSTRAINT offer_versions_creator_fk FOREIGN KEY(company_id,created_by) REFERENCES memberships(company_id,id) ON DELETE RESTRICT,
  CONSTRAINT offer_versions_publisher_fk FOREIGN KEY(company_id,published_by) REFERENCES memberships(company_id,id) ON DELETE RESTRICT,
  CONSTRAINT offer_versions_publish_state_chk CHECK (
    (status='draft' AND published_at IS NULL AND published_by IS NULL)
    OR (status='published' AND published_at IS NOT NULL AND published_by IS NOT NULL)
  ),
  CONSTRAINT offer_versions_validity_chk CHECK(valid_until IS NULL OR valid_until >= issued_on)
);
CREATE INDEX offer_versions_lookup_idx ON offer_versions(company_id,offer_id,version_number DESC);
CREATE UNIQUE INDEX offer_one_draft_version_uq ON offer_versions(company_id,offer_id) WHERE status='draft';

CREATE TABLE offer_items (
  id uuid PRIMARY KEY,
  company_id uuid NOT NULL,
  version_id uuid NOT NULL,
  sort_order integer NOT NULL DEFAULT 0,
  description varchar(500) NOT NULL,
  quantity numeric(14,3) NOT NULL CHECK(quantity > 0),
  unit varchar(20),
  unit_price numeric(14,4) NOT NULL CHECK(unit_price >= 0),
  discount_percent numeric(5,2) NOT NULL DEFAULT 0 CHECK(discount_percent >= 0 AND discount_percent <= 100),
  line_total numeric(14,2) NOT NULL CHECK(line_total >= 0),
  CONSTRAINT offer_items_company_id_id_uq UNIQUE(company_id,id),
  CONSTRAINT offer_items_version_fk FOREIGN KEY(company_id,version_id) REFERENCES offer_versions(company_id,id) ON DELETE RESTRICT
);
CREATE INDEX offer_items_version_order_idx ON offer_items(company_id,version_id,sort_order);

ALTER TABLE offers ENABLE ROW LEVEL SECURITY;
ALTER TABLE offers FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON offers USING(company_id=app_company()) WITH CHECK(company_id=app_company());
ALTER TABLE offer_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE offer_versions FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON offer_versions USING(company_id=app_company()) WITH CHECK(company_id=app_company());
ALTER TABLE offer_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE offer_items FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON offer_items USING(company_id=app_company()) WITH CHECK(company_id=app_company());

REVOKE ALL ON offers,offer_versions,offer_items FROM remeslo_app;
GRANT SELECT,INSERT,UPDATE ON offers,offer_versions TO remeslo_app;
GRANT SELECT,INSERT,UPDATE,DELETE ON offer_items TO remeslo_app;

CREATE FUNCTION guard_offer_version_mutation()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  target_offer uuid;
BEGIN
  IF TG_OP='INSERT' THEN
    IF NEW.status <> 'draft' OR NEW.published_at IS NOT NULL OR NEW.published_by IS NOT NULL THEN
      RAISE EXCEPTION 'Offer versions must be created as drafts.' USING ERRCODE='55000';
    END IF;
    RETURN NEW;
  END IF;
  IF TG_OP='DELETE' THEN
    IF OLD.status='published' THEN
      RAISE EXCEPTION 'Published offer versions are immutable.' USING ERRCODE='55000';
    END IF;
    RETURN OLD;
  END IF;
  IF TG_OP='UPDATE' THEN
    IF OLD.status='published' THEN
      RAISE EXCEPTION 'Published offer versions are immutable.' USING ERRCODE='55000';
    END IF;
    IF ROW(NEW.id,NEW.company_id,NEW.offer_id,NEW.version_number,NEW.created_by,NEW.created_at)
       IS DISTINCT FROM
       ROW(OLD.id,OLD.company_id,OLD.offer_id,OLD.version_number,OLD.created_by,OLD.created_at) THEN
      RAISE EXCEPTION 'Offer version identity cannot be changed.' USING ERRCODE='55000';
    END IF;
    -- Draft content remains editable. The only transition out of draft is
    -- publication, and publication must not change the content being frozen.
    IF NEW.status = 'draft' THEN
      IF NEW.published_at IS NOT NULL OR NEW.published_by IS NOT NULL THEN
        RAISE EXCEPTION 'Draft offer versions cannot have publication metadata.' USING ERRCODE='55000';
      END IF;
      RETURN NEW;
    END IF;
    IF NEW.status <> 'published' OR NEW.published_at IS NULL OR NEW.published_by IS NULL THEN
      RAISE EXCEPTION 'A draft can only transition once to published.' USING ERRCODE='55000';
    END IF;
    IF ROW(NEW.title,NEW.scope_description,NEW.issued_on,NEW.valid_until,NEW.currency,
           NEW.subtotal,NEW.discount_total,NEW.total,NEW.payment_terms,NEW.delivery_terms,
           NEW.note,NEW.customer_snapshot,NEW.company_snapshot)
       IS DISTINCT FROM
       ROW(OLD.title,OLD.scope_description,OLD.issued_on,OLD.valid_until,OLD.currency,
           OLD.subtotal,OLD.discount_total,OLD.total,OLD.payment_terms,OLD.delivery_terms,
           OLD.note,OLD.customer_snapshot,OLD.company_snapshot) THEN
      RAISE EXCEPTION 'Offer content cannot change during publication.' USING ERRCODE='55000';
    END IF;
    RETURN NEW;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER offer_versions_guard BEFORE INSERT OR UPDATE OR DELETE ON offer_versions
FOR EACH ROW EXECUTE FUNCTION guard_offer_version_mutation();

CREATE FUNCTION guard_offer_item_mutation()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  target_version uuid;
  target_company uuid;
  target_status "OfferVersionStatus";
BEGIN
  target_version := CASE WHEN TG_OP='DELETE' THEN OLD.version_id ELSE NEW.version_id END;
  target_company := CASE WHEN TG_OP='DELETE' THEN OLD.company_id ELSE NEW.company_id END;
  SELECT status INTO target_status FROM offer_versions
   WHERE company_id=target_company AND id=target_version FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Offer version not found.' USING ERRCODE='23503'; END IF;
  IF target_status='published' THEN
    RAISE EXCEPTION 'Items of a published offer version are immutable.' USING ERRCODE='55000';
  END IF;
  IF TG_OP='UPDATE' AND (NEW.company_id<>OLD.company_id OR NEW.version_id<>OLD.version_id) THEN
    RAISE EXCEPTION 'Offer item cannot be moved between versions.' USING ERRCODE='55000';
  END IF;
  RETURN CASE WHEN TG_OP='DELETE' THEN OLD ELSE NEW END;
END;
$$;
CREATE TRIGGER offer_items_guard BEFORE INSERT OR UPDATE OR DELETE ON offer_items
FOR EACH ROW EXECUTE FUNCTION guard_offer_item_mutation();

INSERT INTO permissions(code,description) VALUES
 ('offers.view','Zobrazit nabídky'),
 ('offers.create','Vytvářet nabídky'),
 ('offers.manage','Upravovat koncepty nabídek'),
 ('offers.publish','Publikovat nabídky')
ON CONFLICT(code) DO NOTHING;
