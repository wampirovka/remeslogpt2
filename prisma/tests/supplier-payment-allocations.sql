-- Supplier document payment allocation invariants.
BEGIN;
SELECT set_config('app.user_id','00000000-0000-0000-0000-000000000020',true);
SELECT set_config('app.company_id','00000000-0000-0000-0000-000000000001',true);
SET LOCAL ROLE remeslo_app;

INSERT INTO finance_accounts(id,company_id,account_type,name,currency,created_by)
VALUES ('37000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000001','cash','Testovací pokladna dodavatelů','CZK','00000000-0000-0000-0000-000000000040');

INSERT INTO financial_movements(id,company_id,account_id,direction,movement_kind,occurred_on,amount,currency,created_by,description)
VALUES
 ('37000000-0000-0000-0000-000000000002','00000000-0000-0000-0000-000000000001','37000000-0000-0000-0000-000000000001','expense','transaction','2026-12-30',100,'CZK','00000000-0000-0000-0000-000000000040','Platba dodavateli'),
 ('37000000-0000-0000-0000-000000000003','00000000-0000-0000-0000-000000000001','37000000-0000-0000-0000-000000000001','expense','transaction','2026-12-30',50,'CZK','00000000-0000-0000-0000-000000000040','Druhá platba dodavateli');

INSERT INTO purchase_documents(id,company_id,supplier_name,supplier_document_number,issued_on,currency,total,status,created_by)
VALUES
 ('37000000-0000-0000-0000-000000000004','00000000-0000-0000-0000-000000000001','Dodavatel A','FA-TEST-1','2026-12-29','CZK',100,'recorded','00000000-0000-0000-0000-000000000040'),
 ('37000000-0000-0000-0000-000000000005','00000000-0000-0000-0000-000000000001','Dodavatel B','FA-TEST-2','2026-12-29','CZK',100,'recorded','00000000-0000-0000-0000-000000000040');

INSERT INTO purchase_payment_allocations(id,company_id,purchase_document_id,movement_id,amount,created_by)
VALUES ('37000000-0000-0000-0000-000000000006','00000000-0000-0000-0000-000000000001','37000000-0000-0000-0000-000000000004','37000000-0000-0000-0000-000000000002',80,'00000000-0000-0000-0000-000000000040');

DO $supplier$
BEGIN
 BEGIN
  INSERT INTO purchase_payment_allocations(id,company_id,purchase_document_id,movement_id,amount,created_by)
  VALUES ('37000000-0000-0000-0000-000000000007','00000000-0000-0000-0000-000000000001','37000000-0000-0000-0000-000000000004','37000000-0000-0000-0000-000000000003',30,'00000000-0000-0000-0000-000000000040');
  RAISE EXCEPTION 'Expected supplier document over-allocation to fail.';
 EXCEPTION WHEN check_violation THEN NULL; END;
 BEGIN
  INSERT INTO purchase_payment_allocations(id,company_id,purchase_document_id,movement_id,amount,created_by)
  VALUES ('37000000-0000-0000-0000-000000000008','00000000-0000-0000-0000-000000000001','37000000-0000-0000-0000-000000000005','37000000-0000-0000-0000-000000000002',30,'00000000-0000-0000-0000-000000000040');
  RAISE EXCEPTION 'Expected source movement over-allocation to fail.';
 EXCEPTION WHEN check_violation THEN NULL; END;
 BEGIN
  INSERT INTO financial_movements(id,company_id,account_id,direction,movement_kind,occurred_on,amount,currency,reverses_movement_id,created_by)
  VALUES ('37000000-0000-0000-0000-000000000009','00000000-0000-0000-0000-000000000001','37000000-0000-0000-0000-000000000001','income','reversal','2026-12-31',100,'CZK','37000000-0000-0000-0000-000000000002','00000000-0000-0000-0000-000000000040');
  RAISE EXCEPTION 'Expected allocated supplier payment reversal to fail.';
 EXCEPTION WHEN check_violation THEN NULL; END;
END $supplier$;

SELECT set_config('app.change_reason','Oprava částky podle výpisu banky',true);
UPDATE purchase_payment_allocations SET amount=75
 WHERE id='37000000-0000-0000-0000-000000000006';
SELECT set_config('app.change_reason','Vazba byla přiřazena k jinému dokladu',true);
DELETE FROM purchase_payment_allocations WHERE id='37000000-0000-0000-0000-000000000006';

DO $supplier$
BEGIN
 IF (SELECT count(*) FROM purchase_payment_allocation_changes WHERE allocation_id='37000000-0000-0000-0000-000000000006')<>2 THEN
  RAISE EXCEPTION 'Supplier payment allocation corrections must be recorded.';
 END IF;
 IF (SELECT count(*) FROM audit_logs WHERE entity='purchase_payment_allocation' AND entity_id='37000000-0000-0000-0000-000000000006')<>2 THEN
  RAISE EXCEPTION 'Supplier payment allocation corrections must create audit events.';
 END IF;
 IF NOT EXISTS(SELECT 1 FROM financial_movements WHERE id='37000000-0000-0000-0000-000000000002') THEN
  RAISE EXCEPTION 'Removing a payment link must not remove the actual money movement.';
 END IF;
END $supplier$;

ROLLBACK;
