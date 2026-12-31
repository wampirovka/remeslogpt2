-- Billing V1: issued documents, advance application, payment allocation and immutable change history.
CREATE TYPE "BillingDocumentType" AS ENUM ('advance_request','invoice','final_invoice','advance_tax_document','credit_note');
CREATE TYPE "BillingDocumentStatus" AS ENUM ('draft','issued','voided');

INSERT INTO permissions(code,description) VALUES
 ('finance.documents.view','Zobrazit vydané doklady'),
 ('finance.documents.manage','Vytvářet a upravovat vydané doklady'),
 ('finance.documents.issue','Vystavovat doklady'),
 ('finance.payments.allocate','Přiřazovat platby k dokladům'),
 ('finance.tax_export','Exportovat daňovou evidenci')
ON CONFLICT(code) DO NOTHING;

CREATE TABLE billing_documents (
 id uuid PRIMARY KEY,
 company_id uuid NOT NULL REFERENCES companies(id) ON DELETE RESTRICT,
 customer_id uuid NOT NULL,
 job_id uuid,
 document_type "BillingDocumentType" NOT NULL,
 status "BillingDocumentStatus" NOT NULL DEFAULT 'draft',
 document_number varchar(50),
 related_document_id uuid,
 issue_date date NOT NULL,
 due_date date,
 taxable_supply_date date,
 currency char(3) NOT NULL DEFAULT 'CZK' CHECK(currency ~ '^[A-Z]{3}$'),
 title varchar(200) NOT NULL,
 note varchar(3000),
 issuer_snapshot jsonb NOT NULL,
 customer_snapshot jsonb NOT NULL,
 subtotal numeric(14,2) NOT NULL DEFAULT 0 CHECK(subtotal >= 0),
 vat_total numeric(14,2) NOT NULL DEFAULT 0 CHECK(vat_total >= 0),
 total numeric(14,2) NOT NULL DEFAULT 0 CHECK(total >= 0),
 created_by uuid NOT NULL,
 created_at timestamptz(3) NOT NULL DEFAULT now(),
 issued_by uuid,
 issued_at timestamptz(3),
 version integer NOT NULL DEFAULT 1 CHECK(version > 0),
 CONSTRAINT billing_documents_company_id_id_uq UNIQUE(company_id,id),
 CONSTRAINT billing_documents_customer_fk FOREIGN KEY(company_id,customer_id) REFERENCES customers(company_id,id) ON DELETE RESTRICT,
 CONSTRAINT billing_documents_job_fk FOREIGN KEY(company_id,customer_id,job_id) REFERENCES jobs(company_id,customer_id,id) ON DELETE RESTRICT,
 CONSTRAINT billing_documents_related_fk FOREIGN KEY(company_id,related_document_id) REFERENCES billing_documents(company_id,id) ON DELETE RESTRICT,
 CONSTRAINT billing_documents_creator_fk FOREIGN KEY(company_id,created_by) REFERENCES memberships(company_id,id) ON DELETE RESTRICT,
 CONSTRAINT billing_documents_issuer_fk FOREIGN KEY(company_id,issued_by) REFERENCES memberships(company_id,id) ON DELETE RESTRICT,
 CONSTRAINT billing_documents_issue_state_chk CHECK (
   (status='draft' AND issued_at IS NULL AND issued_by IS NULL)
   OR (status IN ('issued','voided') AND issued_at IS NOT NULL AND issued_by IS NOT NULL)
 ),
 CONSTRAINT billing_documents_dates_chk CHECK(due_date IS NULL OR due_date >= issue_date)
);
CREATE UNIQUE INDEX billing_documents_number_uq ON billing_documents(company_id,document_number) WHERE document_number IS NOT NULL;
CREATE INDEX billing_documents_customer_idx ON billing_documents(company_id,customer_id,issue_date DESC);
CREATE INDEX billing_documents_job_idx ON billing_documents(company_id,job_id,issue_date DESC);
CREATE INDEX billing_documents_type_status_idx ON billing_documents(company_id,document_type,status,issue_date DESC);

CREATE TABLE billing_document_items (
 id uuid PRIMARY KEY,
 company_id uuid NOT NULL,
 document_id uuid NOT NULL,
 sort_order integer NOT NULL DEFAULT 0,
 description varchar(500) NOT NULL,
 quantity numeric(14,3) NOT NULL CHECK(quantity > 0),
 unit varchar(20),
 unit_price numeric(14,4) NOT NULL CHECK(unit_price >= 0),
 vat_rate numeric(5,2) CHECK(vat_rate IS NULL OR (vat_rate >= 0 AND vat_rate <= 100)),
 line_net numeric(14,2) NOT NULL CHECK(line_net >= 0),
 line_vat numeric(14,2) NOT NULL CHECK(line_vat >= 0),
 line_total numeric(14,2) NOT NULL CHECK(line_total >= 0),
 CONSTRAINT billing_document_items_company_id_id_uq UNIQUE(company_id,id),
 CONSTRAINT billing_document_items_document_fk FOREIGN KEY(company_id,document_id) REFERENCES billing_documents(company_id,id) ON DELETE RESTRICT
);
CREATE INDEX billing_document_items_order_idx ON billing_document_items(company_id,document_id,sort_order);

CREATE TABLE payment_allocations (
 id uuid PRIMARY KEY,
 company_id uuid NOT NULL,
 movement_id uuid NOT NULL,
 document_id uuid NOT NULL,
 amount numeric(14,2) NOT NULL CHECK(amount > 0),
 created_by uuid NOT NULL,
 created_at timestamptz(3) NOT NULL DEFAULT now(),
 CONSTRAINT payment_allocations_company_id_id_uq UNIQUE(company_id,id),
 CONSTRAINT payment_allocations_movement_fk FOREIGN KEY(company_id,movement_id) REFERENCES financial_movements(company_id,id) ON DELETE RESTRICT,
 CONSTRAINT payment_allocations_document_fk FOREIGN KEY(company_id,document_id) REFERENCES billing_documents(company_id,id) ON DELETE RESTRICT,
 CONSTRAINT payment_allocations_creator_fk FOREIGN KEY(company_id,created_by) REFERENCES memberships(company_id,id) ON DELETE RESTRICT
);
CREATE INDEX payment_allocations_document_idx ON payment_allocations(company_id,document_id);
CREATE INDEX payment_allocations_movement_idx ON payment_allocations(company_id,movement_id);

CREATE TABLE advance_applications (
 id uuid PRIMARY KEY,
 company_id uuid NOT NULL,
 final_document_id uuid NOT NULL,
 advance_document_id uuid NOT NULL,
 amount numeric(14,2) NOT NULL CHECK(amount > 0),
 reason varchar(500),
 created_by uuid NOT NULL,
 created_at timestamptz(3) NOT NULL DEFAULT now(),
 CONSTRAINT advance_applications_company_id_id_uq UNIQUE(company_id,id),
 CONSTRAINT advance_applications_final_fk FOREIGN KEY(company_id,final_document_id) REFERENCES billing_documents(company_id,id) ON DELETE RESTRICT,
 CONSTRAINT advance_applications_advance_fk FOREIGN KEY(company_id,advance_document_id) REFERENCES billing_documents(company_id,id) ON DELETE RESTRICT,
 CONSTRAINT advance_applications_creator_fk FOREIGN KEY(company_id,created_by) REFERENCES memberships(company_id,id) ON DELETE RESTRICT,
 CONSTRAINT advance_applications_not_self_chk CHECK(final_document_id<>advance_document_id)
);
CREATE INDEX advance_applications_final_idx ON advance_applications(company_id,final_document_id);
CREATE INDEX advance_applications_advance_idx ON advance_applications(company_id,advance_document_id);

CREATE TABLE billing_document_change_log (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 company_id uuid NOT NULL,
 document_id uuid NOT NULL,
 entity_type varchar(40) NOT NULL,
 entity_id uuid NOT NULL,
 operation varchar(10) NOT NULL CHECK(operation IN ('UPDATE','DELETE')),
 changed_by uuid NOT NULL,
 changed_at timestamptz(3) NOT NULL DEFAULT now(),
 reason varchar(1000) NOT NULL,
 before_data jsonb NOT NULL,
 after_data jsonb,
 CONSTRAINT billing_document_change_log_document_fk FOREIGN KEY(company_id,document_id) REFERENCES billing_documents(company_id,id) ON DELETE RESTRICT,
 CONSTRAINT billing_document_change_log_actor_fk FOREIGN KEY(company_id,changed_by) REFERENCES memberships(company_id,id) ON DELETE RESTRICT
);
CREATE INDEX billing_document_change_log_lookup_idx ON billing_document_change_log(company_id,document_id,changed_at DESC);

CREATE TABLE payment_allocation_change_log (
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
CREATE INDEX payment_allocation_change_log_lookup_idx ON payment_allocation_change_log(company_id,allocation_id,changed_at DESC);

ALTER TABLE billing_documents ENABLE ROW LEVEL SECURITY;
ALTER TABLE billing_documents FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON billing_documents USING(company_id=app_company()) WITH CHECK(company_id=app_company());
ALTER TABLE billing_document_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE billing_document_items FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON billing_document_items USING(company_id=app_company()) WITH CHECK(company_id=app_company());
ALTER TABLE payment_allocations ENABLE ROW LEVEL SECURITY;
ALTER TABLE payment_allocations FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON payment_allocations USING(company_id=app_company()) WITH CHECK(company_id=app_company());
ALTER TABLE advance_applications ENABLE ROW LEVEL SECURITY;
ALTER TABLE advance_applications FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON advance_applications USING(company_id=app_company()) WITH CHECK(company_id=app_company());
ALTER TABLE billing_document_change_log ENABLE ROW LEVEL SECURITY;
ALTER TABLE billing_document_change_log FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON billing_document_change_log USING(company_id=app_company()) WITH CHECK(company_id=app_company());
ALTER TABLE payment_allocation_change_log ENABLE ROW LEVEL SECURITY;
ALTER TABLE payment_allocation_change_log FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON payment_allocation_change_log USING(company_id=app_company()) WITH CHECK(company_id=app_company());

REVOKE ALL ON billing_documents,billing_document_items,payment_allocations,advance_applications,billing_document_change_log,payment_allocation_change_log FROM remeslo_app;
GRANT SELECT,INSERT,UPDATE ON billing_documents TO remeslo_app;
GRANT SELECT,INSERT,UPDATE,DELETE ON billing_document_items,payment_allocations,advance_applications TO remeslo_app;
GRANT SELECT,INSERT ON billing_document_change_log,payment_allocation_change_log TO remeslo_app;

CREATE FUNCTION billing_record_document_change()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE v_document uuid; v_company uuid; v_reason text; v_membership uuid; v_before jsonb; v_after jsonb;
BEGIN
 v_reason := nullif(current_setting('app.change_reason',true),'');
 IF TG_OP IN ('UPDATE','DELETE') AND (v_reason IS NULL OR length(v_reason)<5) THEN
   RAISE EXCEPTION 'A change reason of at least five characters is required.' USING ERRCODE='23514';
 END IF;
 v_document := CASE WHEN TG_TABLE_NAME='billing_documents' THEN OLD.id ELSE OLD.document_id END;
 v_company := OLD.company_id;
 SELECT id INTO v_membership FROM memberships WHERE company_id=v_company AND user_id=app_user() AND status='active' LIMIT 1;
 IF v_membership IS NULL THEN RAISE EXCEPTION 'Active company membership required for document changes.' USING ERRCODE='42501'; END IF;
 v_before := to_jsonb(OLD);
 IF TG_OP='UPDATE' THEN v_after := to_jsonb(NEW); ELSE v_after := NULL; END IF;
 INSERT INTO billing_document_change_log(company_id,document_id,entity_type,entity_id,operation,changed_by,reason,before_data,after_data)
 VALUES(v_company,v_document,CASE WHEN TG_TABLE_NAME='billing_documents' THEN 'document' ELSE 'item' END,OLD.id,
        TG_OP,v_membership,v_reason,v_before,v_after);
 INSERT INTO audit_logs(id,company_id,user_id,action,entity,entity_id,data)
 VALUES(gen_random_uuid(),v_company,app_user(),'finance.billing_'||lower(TG_OP),CASE WHEN TG_TABLE_NAME='billing_documents' THEN 'billing_document' ELSE 'billing_document_item' END,
        OLD.id,jsonb_build_object('documentId',v_document,'reason',v_reason,'before',v_before,'after',v_after));
 IF TG_OP='DELETE' THEN RETURN OLD; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER billing_documents_change_audit BEFORE UPDATE OR DELETE ON billing_documents
 FOR EACH ROW EXECUTE FUNCTION billing_record_document_change();
CREATE TRIGGER billing_document_items_change_audit BEFORE UPDATE OR DELETE ON billing_document_items
 FOR EACH ROW EXECUTE FUNCTION billing_record_document_change();

CREATE FUNCTION billing_recalculate_totals()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE v_company uuid; v_document uuid;
BEGIN
 v_company := CASE WHEN TG_OP='DELETE' THEN OLD.company_id ELSE NEW.company_id END;
 v_document := CASE WHEN TG_OP='DELETE' THEN OLD.document_id ELSE NEW.document_id END;
 UPDATE billing_documents d SET
   subtotal=x.subtotal, vat_total=x.vat_total, total=x.total, version=version+1
 FROM (SELECT COALESCE(sum(line_net),0)::numeric(14,2) subtotal,
              COALESCE(sum(line_vat),0)::numeric(14,2) vat_total,
              COALESCE(sum(line_total),0)::numeric(14,2) total
       FROM billing_document_items WHERE company_id=v_company AND document_id=v_document) x
 WHERE d.company_id=v_company AND d.id=v_document;
 RETURN NULL;
END $$;
CREATE TRIGGER billing_document_items_totals AFTER INSERT OR UPDATE OR DELETE ON billing_document_items
 FOR EACH ROW EXECUTE FUNCTION billing_recalculate_totals();

CREATE FUNCTION guard_billing_document_insert()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE v_related billing_documents%ROWTYPE;
BEGIN
 IF NEW.status<>'draft' OR NEW.document_number IS NOT NULL OR NEW.issued_at IS NOT NULL OR NEW.issued_by IS NOT NULL THEN
   RAISE EXCEPTION 'Billing documents must be created as drafts.' USING ERRCODE='55000';
 END IF;
 IF NEW.document_type IN ('final_invoice','credit_note','advance_tax_document') THEN
   IF NEW.related_document_id IS NOT NULL THEN
     SELECT * INTO v_related FROM billing_documents WHERE company_id=NEW.company_id AND id=NEW.related_document_id;
     IF NOT FOUND OR v_related.customer_id<>NEW.customer_id OR v_related.currency<>NEW.currency THEN
       RAISE EXCEPTION 'Related document must belong to the same customer and currency.' USING ERRCODE='23514';
     END IF;
   END IF;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER billing_documents_insert_guard BEFORE INSERT ON billing_documents
 FOR EACH ROW EXECUTE FUNCTION guard_billing_document_insert();

CREATE FUNCTION guard_payment_allocation()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE v_doc billing_documents%ROWTYPE; v_move financial_movements%ROWTYPE; v_allocated numeric(14,2); v_applied numeric(14,2);
BEGIN
 SELECT * INTO v_doc FROM billing_documents WHERE company_id=NEW.company_id AND id=NEW.document_id FOR UPDATE;
 SELECT * INTO v_move FROM financial_movements WHERE company_id=NEW.company_id AND id=NEW.movement_id FOR UPDATE;
 IF NOT FOUND OR v_doc.status<>'issued' OR v_move.movement_kind<>'transaction' OR v_move.direction<>'income'
    OR v_move.currency<>v_doc.currency OR v_move.occurred_on IS NULL
    OR v_doc.document_type NOT IN ('advance_request','invoice','final_invoice') THEN
   RAISE EXCEPTION 'An issued receivable and matching income movement are required.' USING ERRCODE='23514';
 END IF;
 SELECT COALESCE(sum(amount),0) INTO v_allocated FROM payment_allocations
  WHERE company_id=NEW.company_id AND movement_id=NEW.movement_id AND id<>NEW.id;
 IF v_allocated+NEW.amount>v_move.amount THEN
   RAISE EXCEPTION 'Payment allocation exceeds the source movement.' USING ERRCODE='23514';
 END IF;
 SELECT COALESCE(sum(amount),0) INTO v_allocated FROM payment_allocations
  WHERE company_id=NEW.company_id AND document_id=NEW.document_id AND id<>NEW.id;
 SELECT COALESCE(sum(amount),0) INTO v_applied FROM advance_applications
  WHERE company_id=NEW.company_id AND final_document_id=NEW.document_id;
 IF v_allocated+v_applied+NEW.amount>v_doc.total THEN
   RAISE EXCEPTION 'Payment allocation exceeds the document open amount.' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER payment_allocations_guard BEFORE INSERT OR UPDATE ON payment_allocations
 FOR EACH ROW EXECUTE FUNCTION guard_payment_allocation();

CREATE FUNCTION guard_advance_application()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE v_final billing_documents%ROWTYPE; v_advance billing_documents%ROWTYPE; v_paid numeric(14,2); v_applied numeric(14,2); v_final_applied numeric(14,2); v_paid_to_final numeric(14,2);
BEGIN
 SELECT * INTO v_final FROM billing_documents WHERE company_id=NEW.company_id AND id=NEW.final_document_id FOR UPDATE;
 SELECT * INTO v_advance FROM billing_documents WHERE company_id=NEW.company_id AND id=NEW.advance_document_id FOR UPDATE;
 IF NOT FOUND OR v_final.document_type<>'final_invoice' OR v_final.status NOT IN ('draft','issued')
    OR v_advance.document_type<>'advance_request' OR v_advance.status<>'issued'
    OR v_final.customer_id<>v_advance.customer_id OR v_final.currency<>v_advance.currency THEN
   RAISE EXCEPTION 'Final invoice and advance must be issued for the same customer and currency.' USING ERRCODE='23514';
 END IF;
 SELECT COALESCE(sum(amount),0) INTO v_paid FROM payment_allocations WHERE company_id=NEW.company_id AND document_id=NEW.advance_document_id AND id<>NEW.id;
 SELECT COALESCE(sum(amount),0) INTO v_applied FROM advance_applications WHERE company_id=NEW.company_id AND advance_document_id=NEW.advance_document_id AND id<>NEW.id;
 IF v_paid-v_applied<NEW.amount THEN
   RAISE EXCEPTION 'Only actually paid and unapplied advance amounts can be deducted.' USING ERRCODE='23514';
 END IF;
 SELECT COALESCE(sum(amount),0) INTO v_final_applied FROM advance_applications WHERE company_id=NEW.company_id AND final_document_id=NEW.final_document_id AND id<>NEW.id;
 SELECT COALESCE(sum(amount),0) INTO v_paid_to_final FROM payment_allocations WHERE company_id=NEW.company_id AND document_id=NEW.final_document_id;
 IF v_final_applied+v_paid_to_final+NEW.amount>v_final.total THEN
   RAISE EXCEPTION 'Advance deduction exceeds the final invoice amount.' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER advance_applications_guard BEFORE INSERT OR UPDATE ON advance_applications
 FOR EACH ROW EXECUTE FUNCTION guard_advance_application();

CREATE FUNCTION billing_advance_application_audit()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE v_membership uuid; v_reason text;
BEGIN
 IF TG_OP IN ('UPDATE','DELETE') THEN
   v_reason:=nullif(current_setting('app.change_reason',true),'');
   IF v_reason IS NULL OR length(v_reason)<5 THEN RAISE EXCEPTION 'Change reason required.' USING ERRCODE='23514'; END IF;
 END IF;
 SELECT id INTO v_membership FROM memberships WHERE company_id=OLD.company_id AND user_id=app_user() AND status='active' LIMIT 1;
 IF TG_OP IN ('UPDATE','DELETE') THEN
   INSERT INTO audit_logs(id,company_id,user_id,action,entity,entity_id,data)
   VALUES(gen_random_uuid(),OLD.company_id,app_user(),'finance.advance_application_'||lower(TG_OP),'advance_application',OLD.id,
    jsonb_build_object('reason',v_reason,'before',to_jsonb(OLD),'after',CASE WHEN TG_OP='UPDATE' THEN to_jsonb(NEW) ELSE NULL END));
 END IF;
 IF TG_OP='DELETE' THEN RETURN OLD; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER advance_applications_change_audit BEFORE UPDATE OR DELETE ON advance_applications
 FOR EACH ROW EXECUTE FUNCTION billing_advance_application_audit();

CREATE FUNCTION billing_payment_allocation_audit()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE v_reason text; v_membership uuid;
BEGIN
 IF TG_OP IN ('UPDATE','DELETE') THEN
  v_reason:=nullif(current_setting('app.change_reason',true),'');
  IF v_reason IS NULL OR length(v_reason)<5 THEN RAISE EXCEPTION 'Change reason required.' USING ERRCODE='23514'; END IF;
  SELECT id INTO v_membership FROM memberships WHERE company_id=OLD.company_id AND user_id=app_user() AND status='active' LIMIT 1;
  INSERT INTO payment_allocation_change_log(company_id,allocation_id,operation,changed_by,reason,before_data,after_data)
  VALUES(OLD.company_id,OLD.id,TG_OP,v_membership,v_reason,to_jsonb(OLD),CASE WHEN TG_OP='UPDATE' THEN to_jsonb(NEW) ELSE NULL END);
  INSERT INTO audit_logs(id,company_id,user_id,action,entity,entity_id,data)
  VALUES(gen_random_uuid(),OLD.company_id,app_user(),'finance.payment_allocation_'||lower(TG_OP),'payment_allocation',OLD.id,
   jsonb_build_object('reason',v_reason,'before',to_jsonb(OLD),'after',CASE WHEN TG_OP='UPDATE' THEN to_jsonb(NEW) ELSE NULL END));
 END IF;
 IF TG_OP='DELETE' THEN RETURN OLD; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER payment_allocations_change_audit BEFORE UPDATE OR DELETE ON payment_allocations
 FOR EACH ROW EXECUTE FUNCTION billing_payment_allocation_audit();

-- History tables are append-only for the application role.
REVOKE UPDATE,DELETE,TRUNCATE ON billing_document_change_log,payment_allocation_change_log FROM remeslo_app;


-- Strengthen correction history: insertions are logged too, while posted money remains ledger-based.
ALTER TABLE billing_document_items
 ADD CONSTRAINT billing_document_items_total_consistency_chk CHECK(line_total=round(line_net+line_vat,2));
ALTER TABLE billing_document_change_log DROP CONSTRAINT billing_document_change_log_operation_check;
ALTER TABLE billing_document_change_log ADD CONSTRAINT billing_document_change_log_operation_check CHECK(operation IN ('INSERT','UPDATE','DELETE'));
ALTER TABLE payment_allocation_change_log DROP CONSTRAINT payment_allocation_change_log_operation_check;
ALTER TABLE payment_allocation_change_log ADD CONSTRAINT payment_allocation_change_log_operation_check CHECK(operation IN ('INSERT','UPDATE','DELETE'));

CREATE OR REPLACE FUNCTION billing_record_document_change()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE v_document uuid; v_company uuid; v_entity uuid; v_reason text; v_membership uuid; v_before jsonb; v_after jsonb;
BEGIN
 IF TG_OP='INSERT' THEN
   v_company:=NEW.company_id;
   IF TG_TABLE_NAME='billing_documents' THEN v_document:=NEW.id; v_entity:=NEW.id;
   ELSE v_document:=NEW.document_id; v_entity:=NEW.id; END IF;
   v_reason:=COALESCE(nullif(current_setting('app.change_reason',true),''),'Vytvoření záznamu');
   v_before:='{}'::jsonb; v_after:=to_jsonb(NEW);
 ELSE
   v_company:=OLD.company_id;
   IF TG_TABLE_NAME='billing_documents' THEN v_document:=OLD.id; v_entity:=OLD.id;
   ELSE v_document:=OLD.document_id; v_entity:=OLD.id; END IF;
   v_reason:=nullif(current_setting('app.change_reason',true),'');
   IF v_reason IS NULL OR length(v_reason)<5 THEN
     RAISE EXCEPTION 'A change reason of at least five characters is required.' USING ERRCODE='23514';
   END IF;
   v_before:=to_jsonb(OLD);
   IF TG_OP='UPDATE' THEN v_after:=to_jsonb(NEW); ELSE v_after:=NULL; END IF;
 END IF;
 SELECT id INTO v_membership FROM memberships WHERE company_id=v_company AND user_id=app_user() AND status='active' LIMIT 1;
 IF v_membership IS NULL THEN RAISE EXCEPTION 'Active company membership required for document changes.' USING ERRCODE='42501'; END IF;
 INSERT INTO billing_document_change_log(company_id,document_id,entity_type,entity_id,operation,changed_by,reason,before_data,after_data)
 VALUES(v_company,v_document,CASE WHEN TG_TABLE_NAME='billing_documents' THEN 'document' ELSE 'item' END,
        v_entity,TG_OP,v_membership,v_reason,v_before,v_after);
 INSERT INTO audit_logs(id,company_id,user_id,action,entity,entity_id,data)
 VALUES(gen_random_uuid(),v_company,app_user(),'finance.billing_'||lower(TG_OP),
        CASE WHEN TG_TABLE_NAME='billing_documents' THEN 'billing_document' ELSE 'billing_document_item' END,
        v_entity,jsonb_build_object('documentId',v_document,'reason',v_reason,'before',v_before,'after',v_after));
 IF TG_OP='DELETE' THEN RETURN OLD; END IF;
 RETURN NEW;
END $$;

DROP TRIGGER billing_documents_change_audit ON billing_documents;
CREATE TRIGGER billing_documents_change_audit BEFORE UPDATE OR DELETE ON billing_documents
 FOR EACH ROW EXECUTE FUNCTION billing_record_document_change();
CREATE TRIGGER billing_documents_insert_audit AFTER INSERT ON billing_documents
 FOR EACH ROW EXECUTE FUNCTION billing_record_document_change();
DROP TRIGGER billing_document_items_change_audit ON billing_document_items;
CREATE TRIGGER billing_document_items_change_audit BEFORE INSERT OR UPDATE OR DELETE ON billing_document_items
 FOR EACH ROW EXECUTE FUNCTION billing_record_document_change();

CREATE FUNCTION guard_billing_document_update()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE v_paid numeric(14,2); v_advance numeric(14,2); v_items record;
BEGIN
 IF ROW(NEW.id,NEW.company_id,NEW.customer_id,NEW.document_type,NEW.currency,NEW.created_by,NEW.created_at)
    IS DISTINCT FROM ROW(OLD.id,OLD.company_id,OLD.customer_id,OLD.document_type,OLD.currency,OLD.created_by,OLD.created_at) THEN
   RAISE EXCEPTION 'Billing document identity fields cannot be changed; create a correcting document.' USING ERRCODE='55000';
 END IF;
 SELECT COALESCE(sum(amount),0) INTO v_paid FROM payment_allocations
  WHERE company_id=NEW.company_id AND document_id=NEW.id;
 SELECT COALESCE(sum(amount),0) INTO v_advance FROM advance_applications
  WHERE company_id=NEW.company_id AND final_document_id=NEW.id;
 IF NEW.total<v_paid+v_advance THEN
   RAISE EXCEPTION 'Document total cannot be reduced below its linked payments and advance deductions.' USING ERRCODE='23514';
 END IF;
 IF ROW(NEW.subtotal,NEW.vat_total,NEW.total) IS DISTINCT FROM ROW(OLD.subtotal,OLD.vat_total,OLD.total) THEN
   SELECT COALESCE(sum(line_net),0)::numeric(14,2) AS subtotal,
          COALESCE(sum(line_vat),0)::numeric(14,2) AS vat_total,
          COALESCE(sum(line_total),0)::numeric(14,2) AS total
     INTO v_items FROM billing_document_items WHERE company_id=NEW.company_id AND document_id=NEW.id;
   IF ROW(NEW.subtotal,NEW.vat_total,NEW.total) IS DISTINCT FROM ROW(v_items.subtotal,v_items.vat_total,v_items.total) THEN
     RAISE EXCEPTION 'Document totals must match the document items.' USING ERRCODE='23514';
   END IF;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER billing_documents_update_guard BEFORE UPDATE ON billing_documents
 FOR EACH ROW EXECUTE FUNCTION guard_billing_document_update();

CREATE OR REPLACE FUNCTION billing_advance_application_audit()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE v_membership uuid; v_reason text; v_company uuid; v_id uuid; v_before jsonb; v_after jsonb;
BEGIN
 IF TG_OP='INSERT' THEN
   v_company:=NEW.company_id; v_id:=NEW.id; v_before:='{}'::jsonb; v_after:=to_jsonb(NEW);
   v_reason:=COALESCE(nullif(current_setting('app.change_reason',true),''),'Započtení zálohy');
 ELSE
   v_company:=OLD.company_id; v_id:=OLD.id; v_before:=to_jsonb(OLD);
   v_after:=CASE WHEN TG_OP='UPDATE' THEN to_jsonb(NEW) ELSE NULL END;
   v_reason:=nullif(current_setting('app.change_reason',true),'');
   IF v_reason IS NULL OR length(v_reason)<5 THEN RAISE EXCEPTION 'Change reason required.' USING ERRCODE='23514'; END IF;
 END IF;
 SELECT id INTO v_membership FROM memberships WHERE company_id=v_company AND user_id=app_user() AND status='active' LIMIT 1;
 IF v_membership IS NULL THEN RAISE EXCEPTION 'Active company membership required.' USING ERRCODE='42501'; END IF;
 INSERT INTO audit_logs(id,company_id,user_id,action,entity,entity_id,data)
 VALUES(gen_random_uuid(),v_company,app_user(),'finance.advance_application_'||lower(TG_OP),'advance_application',v_id,
  jsonb_build_object('reason',v_reason,'before',v_before,'after',v_after));
 IF TG_OP='DELETE' THEN RETURN OLD; END IF;
 RETURN NEW;
END $$;
DROP TRIGGER advance_applications_change_audit ON advance_applications;
CREATE TRIGGER advance_applications_change_audit BEFORE INSERT OR UPDATE OR DELETE ON advance_applications
 FOR EACH ROW EXECUTE FUNCTION billing_advance_application_audit();

CREATE OR REPLACE FUNCTION billing_payment_allocation_audit()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE v_reason text; v_membership uuid; v_company uuid; v_id uuid; v_before jsonb; v_after jsonb;
BEGIN
 IF TG_OP='INSERT' THEN
  v_company:=NEW.company_id; v_id:=NEW.id; v_before:='{}'::jsonb; v_after:=to_jsonb(NEW);
  v_reason:=COALESCE(nullif(current_setting('app.change_reason',true),''),'Přiřazení platby');
 ELSE
  v_company:=OLD.company_id; v_id:=OLD.id; v_before:=to_jsonb(OLD);
  v_after:=CASE WHEN TG_OP='UPDATE' THEN to_jsonb(NEW) ELSE NULL END;
  v_reason:=nullif(current_setting('app.change_reason',true),'');
  IF v_reason IS NULL OR length(v_reason)<5 THEN RAISE EXCEPTION 'Change reason required.' USING ERRCODE='23514'; END IF;
 END IF;
 SELECT id INTO v_membership FROM memberships WHERE company_id=v_company AND user_id=app_user() AND status='active' LIMIT 1;
 IF v_membership IS NULL THEN RAISE EXCEPTION 'Active company membership required.' USING ERRCODE='42501'; END IF;
 INSERT INTO payment_allocation_change_log(company_id,allocation_id,operation,changed_by,reason,before_data,after_data)
 VALUES(v_company,v_id,TG_OP,v_membership,v_reason,v_before,v_after);
 INSERT INTO audit_logs(id,company_id,user_id,action,entity,entity_id,data)
 VALUES(gen_random_uuid(),v_company,app_user(),'finance.payment_allocation_'||lower(TG_OP),'payment_allocation',v_id,
  jsonb_build_object('reason',v_reason,'before',v_before,'after',v_after));
 IF TG_OP='DELETE' THEN RETURN OLD; END IF;
 RETURN NEW;
END $$;
DROP TRIGGER payment_allocations_change_audit ON payment_allocations;
CREATE TRIGGER payment_allocations_change_audit BEFORE INSERT OR UPDATE OR DELETE ON payment_allocations
 FOR EACH ROW EXECUTE FUNCTION billing_payment_allocation_audit();

CREATE FUNCTION guard_billing_document_item_identity()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP='UPDATE' AND ROW(NEW.id,NEW.company_id,NEW.document_id)
    IS DISTINCT FROM ROW(OLD.id,OLD.company_id,OLD.document_id) THEN
   RAISE EXCEPTION 'A document item cannot be moved to another document.' USING ERRCODE='55000';
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER billing_document_items_identity_guard BEFORE UPDATE ON billing_document_items
 FOR EACH ROW EXECUTE FUNCTION guard_billing_document_item_identity();


CREATE OR REPLACE FUNCTION guard_payment_allocation()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
 v_doc billing_documents%ROWTYPE; v_move financial_movements%ROWTYPE;
 v_allocated numeric(14,2); v_applied numeric(14,2);
 v_doc_id uuid; v_move_id uuid; v_amount numeric(14,2);
BEGIN
 v_doc_id:=CASE WHEN TG_OP='DELETE' THEN OLD.document_id ELSE NEW.document_id END;
 v_move_id:=CASE WHEN TG_OP='DELETE' THEN OLD.movement_id ELSE NEW.movement_id END;
 v_amount:=CASE WHEN TG_OP='DELETE' THEN 0 ELSE NEW.amount END;
 SELECT * INTO v_doc FROM billing_documents WHERE company_id=COALESCE(NEW.company_id,OLD.company_id) AND id=v_doc_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Billing document not found.' USING ERRCODE='23514'; END IF;
 IF TG_OP<>'DELETE' THEN
  SELECT * INTO v_move FROM financial_movements WHERE company_id=NEW.company_id AND id=NEW.movement_id FOR UPDATE;
  IF NOT FOUND OR v_doc.status<>'issued' OR v_move.movement_kind<>'transaction' OR v_move.direction<>'income'
     OR v_move.currency<>v_doc.currency OR v_doc.document_type NOT IN ('advance_request','invoice','final_invoice') THEN
    RAISE EXCEPTION 'An issued receivable and matching income movement are required.' USING ERRCODE='23514';
  END IF;
  SELECT COALESCE(sum(amount),0) INTO v_allocated FROM payment_allocations
   WHERE company_id=NEW.company_id AND movement_id=NEW.movement_id AND id<>NEW.id;
  IF v_allocated+NEW.amount>v_move.amount THEN
    RAISE EXCEPTION 'Payment allocation exceeds the source movement.' USING ERRCODE='23514';
  END IF;
 END IF;
 SELECT COALESCE(sum(amount),0) INTO v_allocated FROM payment_allocations
  WHERE company_id=COALESCE(NEW.company_id,OLD.company_id) AND document_id=v_doc_id
    AND id<>CASE WHEN TG_OP='DELETE' THEN OLD.id ELSE NEW.id END;
 SELECT COALESCE(sum(amount),0) INTO v_applied FROM advance_applications
  WHERE company_id=COALESCE(NEW.company_id,OLD.company_id) AND final_document_id=v_doc_id;
 IF v_allocated+v_applied+v_amount>v_doc.total THEN
   RAISE EXCEPTION 'Payment allocation exceeds the document open amount.' USING ERRCODE='23514';
 END IF;
 IF v_doc.document_type='advance_request' THEN
  SELECT COALESCE(sum(amount),0) INTO v_applied FROM advance_applications
   WHERE company_id=COALESCE(NEW.company_id,OLD.company_id) AND advance_document_id=v_doc_id;
  IF v_allocated+v_amount<v_applied THEN
   RAISE EXCEPTION 'A received advance cannot be reduced below the amount already deducted from final invoices.' USING ERRCODE='23514';
  END IF;
 END IF;
 IF TG_OP='DELETE' THEN RETURN OLD; END IF;
 RETURN NEW;
END $$;
DROP TRIGGER payment_allocations_guard ON payment_allocations;
CREATE TRIGGER payment_allocations_guard BEFORE INSERT OR UPDATE OR DELETE ON payment_allocations
 FOR EACH ROW EXECUTE FUNCTION guard_payment_allocation();

CREATE FUNCTION prevent_reversal_of_allocated_payment()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.movement_kind='reversal' AND EXISTS (
   SELECT 1 FROM payment_allocations WHERE company_id=NEW.company_id AND movement_id=NEW.reverses_movement_id
 ) THEN
   RAISE EXCEPTION 'Unallocate the payment from documents before reversing the financial movement.' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER financial_movement_allocation_guard BEFORE INSERT ON financial_movements
 FOR EACH ROW EXECUTE FUNCTION prevent_reversal_of_allocated_payment();

CREATE FUNCTION guard_payment_allocation_link_identity()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF ROW(NEW.id,NEW.company_id,NEW.movement_id,NEW.document_id,NEW.created_by,NEW.created_at)
    IS DISTINCT FROM ROW(OLD.id,OLD.company_id,OLD.movement_id,OLD.document_id,OLD.created_by,OLD.created_at) THEN
   RAISE EXCEPTION 'Payment allocation links are corrected by removing and recreating the allocation.' USING ERRCODE='55000';
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER payment_allocations_link_identity_guard BEFORE UPDATE ON payment_allocations
 FOR EACH ROW EXECUTE FUNCTION guard_payment_allocation_link_identity();

CREATE FUNCTION guard_advance_application_link_identity()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF ROW(NEW.id,NEW.company_id,NEW.final_document_id,NEW.advance_document_id,NEW.created_by,NEW.created_at)
    IS DISTINCT FROM ROW(OLD.id,OLD.company_id,OLD.final_document_id,OLD.advance_document_id,OLD.created_by,OLD.created_at) THEN
   RAISE EXCEPTION 'Advance application links are corrected by removing and recreating the application.' USING ERRCODE='55000';
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER advance_applications_link_identity_guard BEFORE UPDATE ON advance_applications
 FOR EACH ROW EXECUTE FUNCTION guard_advance_application_link_identity();

CREATE OR REPLACE FUNCTION guard_payment_allocation()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
 v_doc billing_documents%ROWTYPE; v_move financial_movements%ROWTYPE;
 v_allocated numeric(14,2); v_applied numeric(14,2);
 v_doc_id uuid; v_company uuid; v_amount numeric(14,2);
BEGIN
 v_company:=CASE WHEN TG_OP='DELETE' THEN OLD.company_id ELSE NEW.company_id END;
 v_doc_id:=CASE WHEN TG_OP='DELETE' THEN OLD.document_id ELSE NEW.document_id END;
 v_amount:=CASE WHEN TG_OP='DELETE' THEN 0 ELSE NEW.amount END;
 SELECT * INTO v_doc FROM billing_documents WHERE company_id=v_company AND id=v_doc_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Billing document not found.' USING ERRCODE='23514'; END IF;
 IF TG_OP<>'DELETE' THEN
  SELECT * INTO v_move FROM financial_movements WHERE company_id=NEW.company_id AND id=NEW.movement_id FOR UPDATE;
  IF NOT FOUND OR v_doc.status<>'issued' OR v_move.movement_kind<>'transaction' OR v_move.direction<>'income'
     OR v_move.currency<>v_doc.currency OR v_doc.document_type NOT IN ('advance_request','invoice','final_invoice')
     OR EXISTS(SELECT 1 FROM financial_movements r WHERE r.company_id=NEW.company_id AND r.reverses_movement_id=NEW.movement_id) THEN
    RAISE EXCEPTION 'An issued receivable and unreversed matching income movement are required.' USING ERRCODE='23514';
  END IF;
  SELECT COALESCE(sum(amount),0) INTO v_allocated FROM payment_allocations
   WHERE company_id=NEW.company_id AND movement_id=NEW.movement_id AND id<>NEW.id;
  IF v_allocated+NEW.amount>v_move.amount THEN
    RAISE EXCEPTION 'Payment allocation exceeds the source movement.' USING ERRCODE='23514';
  END IF;
 END IF;
 SELECT COALESCE(sum(amount),0) INTO v_allocated FROM payment_allocations
  WHERE company_id=v_company AND document_id=v_doc_id
    AND id<>CASE WHEN TG_OP='DELETE' THEN OLD.id ELSE NEW.id END;
 SELECT COALESCE(sum(amount),0) INTO v_applied FROM advance_applications
  WHERE company_id=v_company AND final_document_id=v_doc_id;
 IF v_allocated+v_applied+v_amount>v_doc.total THEN
   RAISE EXCEPTION 'Payment allocation exceeds the document open amount.' USING ERRCODE='23514';
 END IF;
 IF v_doc.document_type='advance_request' THEN
  SELECT COALESCE(sum(amount),0) INTO v_applied FROM advance_applications
   WHERE company_id=v_company AND advance_document_id=v_doc_id;
  IF v_allocated+v_amount<v_applied THEN
   RAISE EXCEPTION 'A received advance cannot be reduced below the amount already deducted from final invoices.' USING ERRCODE='23514';
  END IF;
 END IF;
 IF TG_OP='DELETE' THEN RETURN OLD; END IF;
 RETURN NEW;
END $$;

CREATE FUNCTION prevent_voided_billing_document_edits()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE v_status "BillingDocumentStatus"; v_doc uuid; v_company uuid;
BEGIN
 IF TG_OP='UPDATE' OR TG_OP='DELETE' THEN
  v_doc:=OLD.id; v_company:=OLD.company_id;
 ELSE
  v_doc:=NEW.document_id; v_company:=NEW.company_id;
 END IF;
 IF TG_TABLE_NAME='billing_document_items' THEN
  SELECT status INTO v_status FROM billing_documents WHERE company_id=v_company AND id=v_doc FOR UPDATE;
  IF NOT FOUND OR v_status='voided' THEN RAISE EXCEPTION 'Voided or missing billing documents cannot be edited.' USING ERRCODE='55000'; END IF;
 ELSE
  IF OLD.status='voided' THEN RAISE EXCEPTION 'Voided billing documents cannot be edited.' USING ERRCODE='55000'; END IF;
 END IF;
 IF TG_OP='DELETE' THEN RETURN OLD; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER billing_documents_voided_guard BEFORE UPDATE ON billing_documents
 FOR EACH ROW EXECUTE FUNCTION prevent_voided_billing_document_edits();
CREATE TRIGGER billing_document_items_voided_guard BEFORE INSERT OR UPDATE OR DELETE ON billing_document_items
 FOR EACH ROW EXECUTE FUNCTION prevent_voided_billing_document_edits();

CREATE OR REPLACE FUNCTION prevent_voided_billing_document_edits()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE v_status "BillingDocumentStatus"; v_doc uuid; v_company uuid;
BEGIN
 IF TG_TABLE_NAME='billing_document_items' THEN
  IF TG_OP='DELETE' THEN v_doc:=OLD.document_id; v_company:=OLD.company_id;
  ELSE v_doc:=NEW.document_id; v_company:=NEW.company_id; END IF;
  SELECT status INTO v_status FROM billing_documents WHERE company_id=v_company AND id=v_doc FOR UPDATE;
  IF NOT FOUND OR v_status='voided' THEN RAISE EXCEPTION 'Voided or missing billing documents cannot be edited.' USING ERRCODE='55000'; END IF;
 ELSE
  IF OLD.status='voided' THEN RAISE EXCEPTION 'Voided billing documents cannot be edited.' USING ERRCODE='55000'; END IF;
 END IF;
 IF TG_OP='DELETE' THEN RETURN OLD; END IF;
 RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION guard_payment_allocation()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
 v_doc billing_documents%ROWTYPE; v_move financial_movements%ROWTYPE;
 v_allocated numeric(14,2); v_applied numeric(14,2);
 v_doc_id uuid; v_company uuid; v_amount numeric(14,2);
BEGIN
 v_company:=CASE WHEN TG_OP='DELETE' THEN OLD.company_id ELSE NEW.company_id END;
 v_doc_id:=CASE WHEN TG_OP='DELETE' THEN OLD.document_id ELSE NEW.document_id END;
 v_amount:=CASE WHEN TG_OP='DELETE' THEN 0 ELSE NEW.amount END;
 SELECT * INTO v_doc FROM billing_documents WHERE company_id=v_company AND id=v_doc_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Billing document not found.' USING ERRCODE='23514'; END IF;
 IF TG_OP<>'DELETE' THEN
  -- Advisory lock serializes allocations without granting UPDATE on the immutable money ledger.
  PERFORM pg_advisory_xact_lock(hashtextextended(NEW.movement_id::text,0));
  SELECT * INTO v_move FROM financial_movements WHERE company_id=NEW.company_id AND id=NEW.movement_id;
  IF NOT FOUND OR v_doc.status<>'issued' OR v_move.movement_kind<>'transaction' OR v_move.direction<>'income'
     OR v_move.currency<>v_doc.currency OR v_doc.document_type NOT IN ('advance_request','invoice','final_invoice')
     OR EXISTS(SELECT 1 FROM financial_movements r WHERE r.company_id=NEW.company_id AND r.reverses_movement_id=NEW.movement_id) THEN
    RAISE EXCEPTION 'An issued receivable and unreversed matching income movement are required.' USING ERRCODE='23514';
  END IF;
  SELECT COALESCE(sum(amount),0) INTO v_allocated FROM payment_allocations
   WHERE company_id=NEW.company_id AND movement_id=NEW.movement_id AND id<>NEW.id;
  IF v_allocated+NEW.amount>v_move.amount THEN
    RAISE EXCEPTION 'Payment allocation exceeds the source movement.' USING ERRCODE='23514';
  END IF;
 END IF;
 SELECT COALESCE(sum(amount),0) INTO v_allocated FROM payment_allocations
  WHERE company_id=v_company AND document_id=v_doc_id
    AND id<>CASE WHEN TG_OP='DELETE' THEN OLD.id ELSE NEW.id END;
 SELECT COALESCE(sum(amount),0) INTO v_applied FROM advance_applications
  WHERE company_id=v_company AND final_document_id=v_doc_id;
 IF v_allocated+v_applied+v_amount>v_doc.total THEN
   RAISE EXCEPTION 'Payment allocation exceeds the document open amount.' USING ERRCODE='23514';
 END IF;
 IF v_doc.document_type='advance_request' THEN
  SELECT COALESCE(sum(amount),0) INTO v_applied FROM advance_applications
   WHERE company_id=v_company AND advance_document_id=v_doc_id;
  IF v_allocated+v_amount<v_applied THEN
   RAISE EXCEPTION 'A received advance cannot be reduced below the amount already deducted from final invoices.' USING ERRCODE='23514';
  END IF;
 END IF;
 IF TG_OP='DELETE' THEN RETURN OLD; END IF;
 RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION prevent_reversal_of_allocated_payment()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.movement_kind='reversal' THEN
  PERFORM pg_advisory_xact_lock(hashtextextended(NEW.reverses_movement_id::text,0));
  IF EXISTS (SELECT 1 FROM payment_allocations WHERE company_id=NEW.company_id AND movement_id=NEW.reverses_movement_id) THEN
   RAISE EXCEPTION 'Unallocate the payment from documents before reversing the financial movement.' USING ERRCODE='23514';
  END IF;
 END IF;
 RETURN NEW;
END $$;
