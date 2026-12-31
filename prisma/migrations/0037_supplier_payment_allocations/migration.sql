-- Supplier documents and actual outgoing payment allocations.
INSERT INTO permissions(code,description) VALUES
 ('finance.purchase_payments.view','Zobrazit úhrady přijatých dokladů'),
 ('finance.purchase_payments.manage','Přiřazovat a opravovat úhrady přijatých dokladů')
ON CONFLICT(code) DO NOTHING;

CREATE TABLE purchase_payment_allocations (
 id uuid PRIMARY KEY,
 company_id uuid NOT NULL,
 purchase_document_id uuid NOT NULL,
 movement_id uuid NOT NULL,
 amount numeric(14,2) NOT NULL CHECK(amount > 0),
 created_by uuid NOT NULL,
 created_at timestamptz(3) NOT NULL DEFAULT now(),
 CONSTRAINT purchase_payment_allocations_company_id_id_uq UNIQUE(company_id,id),
 CONSTRAINT purchase_payment_allocations_document_fk FOREIGN KEY(company_id,purchase_document_id)
  REFERENCES purchase_documents(company_id,id) ON DELETE RESTRICT,
 CONSTRAINT purchase_payment_allocations_movement_fk FOREIGN KEY(company_id,movement_id)
  REFERENCES financial_movements(company_id,id) ON DELETE RESTRICT,
 CONSTRAINT purchase_payment_allocations_creator_fk FOREIGN KEY(company_id,created_by)
  REFERENCES memberships(company_id,id) ON DELETE RESTRICT
);
CREATE INDEX purchase_payment_allocations_document_idx ON purchase_payment_allocations(company_id,purchase_document_id);
CREATE INDEX purchase_payment_allocations_movement_idx ON purchase_payment_allocations(company_id,movement_id);

CREATE TABLE purchase_payment_allocation_changes (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 company_id uuid NOT NULL,
 allocation_id uuid NOT NULL,
 operation varchar(10) NOT NULL CHECK(operation IN ('UPDATE','DELETE')),
 changed_by uuid NOT NULL,
 changed_at timestamptz(3) NOT NULL DEFAULT now(),
 reason varchar(1000) NOT NULL,
 before_data jsonb NOT NULL,
 after_data jsonb
);
CREATE INDEX purchase_payment_allocation_changes_lookup_idx
 ON purchase_payment_allocation_changes(company_id,allocation_id,changed_at DESC);

ALTER TABLE purchase_payment_allocations ENABLE ROW LEVEL SECURITY;
ALTER TABLE purchase_payment_allocations FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON purchase_payment_allocations USING(company_id=app_company()) WITH CHECK(company_id=app_company());
ALTER TABLE purchase_payment_allocation_changes ENABLE ROW LEVEL SECURITY;
ALTER TABLE purchase_payment_allocation_changes FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON purchase_payment_allocation_changes USING(company_id=app_company()) WITH CHECK(company_id=app_company());

REVOKE ALL ON purchase_payment_allocations,purchase_payment_allocation_changes FROM remeslo_app;
GRANT SELECT,INSERT,UPDATE,DELETE ON purchase_payment_allocations TO remeslo_app;
GRANT SELECT,INSERT ON purchase_payment_allocation_changes TO remeslo_app;

CREATE FUNCTION guard_purchase_payment_allocation()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
 v_company uuid; v_document uuid; v_movement uuid; v_amount numeric(14,2);
 v_doc purchase_documents%ROWTYPE; v_move financial_movements%ROWTYPE;
 v_existing numeric(14,2); v_reason text; v_membership uuid;
BEGIN
 v_company:=CASE WHEN TG_OP='DELETE' THEN OLD.company_id ELSE NEW.company_id END;
 v_document:=CASE WHEN TG_OP='DELETE' THEN OLD.purchase_document_id ELSE NEW.purchase_document_id END;
 v_movement:=CASE WHEN TG_OP='DELETE' THEN OLD.movement_id ELSE NEW.movement_id END;
 v_amount:=CASE WHEN TG_OP='DELETE' THEN 0 ELSE NEW.amount END;

 IF TG_OP IN ('UPDATE','DELETE') THEN
  v_reason:=nullif(current_setting('app.change_reason',true),'');
  IF v_reason IS NULL OR length(v_reason)<5 THEN
   RAISE EXCEPTION 'A change reason of at least five characters is required.' USING ERRCODE='23514';
  END IF;
 END IF;

 SELECT * INTO v_doc FROM purchase_documents
  WHERE company_id=v_company AND id=v_document FOR UPDATE;
 IF NOT FOUND OR v_doc.status<>'recorded' THEN
  RAISE EXCEPTION 'Only a recorded supplier document can be settled.' USING ERRCODE='23514';
 END IF;

 IF TG_OP<>'DELETE' THEN
  PERFORM pg_advisory_xact_lock(hashtextextended(v_movement::text,0));
  SELECT * INTO v_move FROM financial_movements
   WHERE company_id=v_company AND id=v_movement;
  IF NOT FOUND OR v_move.direction<>'expense' OR v_move.movement_kind<>'transaction'
     OR v_move.currency<>v_doc.currency
     OR EXISTS(SELECT 1 FROM financial_movements r WHERE r.company_id=v_company AND r.reverses_movement_id=v_movement) THEN
   RAISE EXCEPTION 'An unreversed outgoing transaction in the document currency is required.' USING ERRCODE='23514';
  END IF;
  SELECT COALESCE(sum(amount),0) INTO v_existing FROM purchase_payment_allocations
   WHERE company_id=v_company AND movement_id=v_movement AND id<>NEW.id;
  IF v_existing+NEW.amount>v_move.amount THEN
   RAISE EXCEPTION 'Supplier payment allocation exceeds the source movement.' USING ERRCODE='23514';
  END IF;
 END IF;

 SELECT COALESCE(sum(amount),0) INTO v_existing FROM purchase_payment_allocations
  WHERE company_id=v_company AND purchase_document_id=v_document
   AND (TG_OP='INSERT' OR id<>OLD.id);
 IF v_existing+v_amount>v_doc.total THEN
  RAISE EXCEPTION 'Supplier document payment allocations exceed its total.' USING ERRCODE='23514';
 END IF;

 IF TG_OP IN ('UPDATE','DELETE') THEN
  SELECT id INTO v_membership FROM memberships
   WHERE company_id=v_company AND user_id=app_user() AND status='active' LIMIT 1;
  IF v_membership IS NULL THEN RAISE EXCEPTION 'Active membership required.' USING ERRCODE='42501'; END IF;
  INSERT INTO purchase_payment_allocation_changes(company_id,allocation_id,operation,changed_by,reason,before_data,after_data)
  VALUES(v_company,OLD.id,TG_OP,v_membership,v_reason,to_jsonb(OLD),CASE WHEN TG_OP='UPDATE' THEN to_jsonb(NEW) ELSE NULL END);
  INSERT INTO audit_logs(id,company_id,user_id,action,entity,entity_id,data)
  VALUES(gen_random_uuid(),v_company,app_user(),'finance.purchase_payment_'||lower(TG_OP),
   'purchase_payment_allocation',OLD.id,jsonb_build_object('reason',v_reason,'before',to_jsonb(OLD),'after',CASE WHEN TG_OP='UPDATE' THEN to_jsonb(NEW) ELSE NULL END));
 END IF;
 IF TG_OP='DELETE' THEN RETURN OLD; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER purchase_payment_allocation_guard
 BEFORE INSERT OR UPDATE OR DELETE ON purchase_payment_allocations
 FOR EACH ROW EXECUTE FUNCTION guard_purchase_payment_allocation();

CREATE FUNCTION prevent_reversal_of_allocated_supplier_payment()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.movement_kind='reversal' THEN
  PERFORM pg_advisory_xact_lock(hashtextextended(NEW.reverses_movement_id::text,0));
  IF EXISTS(SELECT 1 FROM purchase_payment_allocations
   WHERE company_id=NEW.company_id AND movement_id=NEW.reverses_movement_id) THEN
   RAISE EXCEPTION 'Remove or correct supplier document allocations before reversing this payment.' USING ERRCODE='23514';
  END IF;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER financial_movement_supplier_payment_guard
 BEFORE INSERT ON financial_movements
 FOR EACH ROW EXECUTE FUNCTION prevent_reversal_of_allocated_supplier_payment();

CREATE FUNCTION prevent_supplier_payment_relink()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.id<>OLD.id OR NEW.company_id<>OLD.company_id
    OR NEW.purchase_document_id<>OLD.purchase_document_id OR NEW.movement_id<>OLD.movement_id
    OR NEW.created_by<>OLD.created_by OR NEW.created_at<>OLD.created_at THEN
  RAISE EXCEPTION 'A supplier payment allocation can only change its amount.' USING ERRCODE='55000';
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER purchase_payment_allocation_identity_guard
 BEFORE UPDATE ON purchase_payment_allocations
 FOR EACH ROW EXECUTE FUNCTION prevent_supplier_payment_relink();

CREATE OR REPLACE FUNCTION guard_purchase_payment_allocation()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
 v_company uuid; v_document uuid; v_movement uuid; v_amount numeric(14,2);
 v_doc purchase_documents%ROWTYPE; v_move financial_movements%ROWTYPE;
 v_existing numeric(14,2); v_reason text; v_membership uuid;
BEGIN
 v_company:=CASE WHEN TG_OP='DELETE' THEN OLD.company_id ELSE NEW.company_id END;
 v_document:=CASE WHEN TG_OP='DELETE' THEN OLD.purchase_document_id ELSE NEW.purchase_document_id END;
 v_movement:=CASE WHEN TG_OP='DELETE' THEN OLD.movement_id ELSE NEW.movement_id END;
 v_amount:=CASE WHEN TG_OP='DELETE' THEN 0 ELSE NEW.amount END;
 IF TG_OP IN ('UPDATE','DELETE') THEN
  v_reason:=nullif(current_setting('app.change_reason',true),'');
  IF v_reason IS NULL OR length(v_reason)<5 THEN
   RAISE EXCEPTION 'A change reason of at least five characters is required.' USING ERRCODE='23514';
  END IF;
 END IF;
 SELECT * INTO v_doc FROM purchase_documents WHERE company_id=v_company AND id=v_document FOR UPDATE;
 IF NOT FOUND OR v_doc.status<>'recorded' THEN
  RAISE EXCEPTION 'Only a recorded supplier document can be settled.' USING ERRCODE='23514';
 END IF;
 IF TG_OP<>'DELETE' THEN
  PERFORM pg_advisory_xact_lock(hashtextextended(v_movement::text,0));
  SELECT * INTO v_move FROM financial_movements WHERE company_id=v_company AND id=v_movement;
  IF NOT FOUND OR v_move.direction<>'expense' OR v_move.movement_kind<>'transaction'
     OR v_move.currency<>v_doc.currency
     OR EXISTS(SELECT 1 FROM financial_movements r WHERE r.company_id=v_company AND r.reverses_movement_id=v_movement) THEN
   RAISE EXCEPTION 'An unreversed outgoing transaction in the document currency is required.' USING ERRCODE='23514';
  END IF;
  IF TG_OP='INSERT' THEN
   SELECT COALESCE(sum(amount),0) INTO v_existing FROM purchase_payment_allocations
    WHERE company_id=v_company AND movement_id=v_movement;
  ELSE
   SELECT COALESCE(sum(amount),0) INTO v_existing FROM purchase_payment_allocations
    WHERE company_id=v_company AND movement_id=v_movement AND id<>OLD.id;
  END IF;
  IF v_existing+NEW.amount>v_move.amount THEN
   RAISE EXCEPTION 'Supplier payment allocation exceeds the source movement.' USING ERRCODE='23514';
  END IF;
 END IF;
 IF TG_OP='INSERT' THEN
  SELECT COALESCE(sum(amount),0) INTO v_existing FROM purchase_payment_allocations
   WHERE company_id=v_company AND purchase_document_id=v_document;
 ELSE
  SELECT COALESCE(sum(amount),0) INTO v_existing FROM purchase_payment_allocations
   WHERE company_id=v_company AND purchase_document_id=v_document AND id<>OLD.id;
 END IF;
 IF v_existing+v_amount>v_doc.total THEN
  RAISE EXCEPTION 'Supplier document payment allocations exceed its total.' USING ERRCODE='23514';
 END IF;
 IF TG_OP IN ('UPDATE','DELETE') THEN
  SELECT id INTO v_membership FROM memberships
   WHERE company_id=v_company AND user_id=app_user() AND status='active' LIMIT 1;
  IF v_membership IS NULL THEN RAISE EXCEPTION 'Active membership required.' USING ERRCODE='42501'; END IF;
  INSERT INTO purchase_payment_allocation_changes(company_id,allocation_id,operation,changed_by,reason,before_data,after_data)
  VALUES(v_company,OLD.id,TG_OP,v_membership,v_reason,to_jsonb(OLD),CASE WHEN TG_OP='UPDATE' THEN to_jsonb(NEW) ELSE NULL END);
  INSERT INTO audit_logs(id,company_id,user_id,action,entity,entity_id,data)
  VALUES(gen_random_uuid(),v_company,app_user(),'finance.purchase_payment_'||lower(TG_OP),
   'purchase_payment_allocation',OLD.id,jsonb_build_object('reason',v_reason,'before',to_jsonb(OLD),'after',CASE WHEN TG_OP='UPDATE' THEN to_jsonb(NEW) ELSE NULL END));
 END IF;
 IF TG_OP='DELETE' THEN RETURN OLD; END IF;
 RETURN NEW;
END $$;
