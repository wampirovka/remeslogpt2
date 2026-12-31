-- Billing and payment invariants. Run after dev seed as database owner.
BEGIN;
SELECT set_config('app.user_id','00000000-0000-0000-0000-000000000020',true);
SELECT set_config('app.company_id','00000000-0000-0000-0000-000000000001',true);
SET LOCAL ROLE remeslo_app;

INSERT INTO finance_accounts(id,company_id,account_type,name,currency,created_by)
VALUES ('20000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000001','cash','Fakturační test pokladna','CZK','00000000-0000-0000-0000-000000000040');

INSERT INTO financial_movements(id,company_id,account_id,direction,movement_kind,occurred_on,amount,currency,created_by,description)
VALUES ('20000000-0000-0000-0000-000000000002','00000000-0000-0000-0000-000000000001','20000000-0000-0000-0000-000000000001','income','transaction','2026-01-10',500,'CZK','00000000-0000-0000-0000-000000000040','Úhrada zálohy');

INSERT INTO billing_documents(id,company_id,customer_id,document_type,issue_date,due_date,currency,title,issuer_snapshot,customer_snapshot,created_by)
VALUES ('20000000-0000-0000-0000-000000000003','00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000002','advance_request','2026-01-01','2026-01-15','CZK','Záloha','{}','{"name":"Novákovi"}','00000000-0000-0000-0000-000000000040');
SELECT set_config('app.change_reason','Test: přidání položky zálohy',true);
INSERT INTO billing_document_items(id,company_id,document_id,description,quantity,unit_price,line_net,line_vat,line_total)
VALUES ('20000000-0000-0000-0000-000000000004','00000000-0000-0000-0000-000000000001','20000000-0000-0000-0000-000000000003','Záloha na práci',1,500,500,0,500);
UPDATE billing_documents SET document_number='ZAL-2026-0001',status='issued',issued_at=now(),issued_by='00000000-0000-0000-0000-000000000040'
WHERE id='20000000-0000-0000-0000-000000000003';
INSERT INTO payment_allocations(id,company_id,movement_id,document_id,amount,created_by)
VALUES ('20000000-0000-0000-0000-000000000005','00000000-0000-0000-0000-000000000001','20000000-0000-0000-0000-000000000002','20000000-0000-0000-0000-000000000003',500,'00000000-0000-0000-0000-000000000040');

INSERT INTO billing_documents(id,company_id,customer_id,document_type,issue_date,due_date,currency,title,issuer_snapshot,customer_snapshot,created_by)
VALUES ('20000000-0000-0000-0000-000000000006','00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000002','final_invoice','2026-01-20','2026-02-05','CZK','Konečné vyúčtování','{}','{"name":"Novákovi"}','00000000-0000-0000-0000-000000000040');
SELECT set_config('app.change_reason','Test: přidání položky konečné faktury',true);
INSERT INTO billing_document_items(id,company_id,document_id,description,quantity,unit_price,line_net,line_vat,line_total)
VALUES ('20000000-0000-0000-0000-000000000007','00000000-0000-0000-0000-000000000001','20000000-0000-0000-0000-000000000006','Realizace zakázky',1,1000,1000,0,1000);
INSERT INTO advance_applications(id,company_id,final_document_id,advance_document_id,amount,reason,created_by)
VALUES ('20000000-0000-0000-0000-000000000008','00000000-0000-0000-0000-000000000001','20000000-0000-0000-0000-000000000006','20000000-0000-0000-0000-000000000003',500,'Započtení zaplacené zálohy','00000000-0000-0000-0000-000000000040');
UPDATE billing_documents SET document_number='KON-2026-0001',status='issued',issued_at=now(),issued_by='00000000-0000-0000-0000-000000000040'
WHERE id='20000000-0000-0000-0000-000000000006';

INSERT INTO financial_movements(id,company_id,account_id,direction,movement_kind,occurred_on,amount,currency,created_by,description)
VALUES ('20000000-0000-0000-0000-000000000009','00000000-0000-0000-0000-000000000001','20000000-0000-0000-0000-000000000001','income','transaction','2026-02-01',500,'CZK','00000000-0000-0000-0000-000000000040','Doplatek faktury');
INSERT INTO payment_allocations(id,company_id,movement_id,document_id,amount,created_by)
VALUES ('20000000-0000-0000-0000-000000000010','00000000-0000-0000-0000-000000000001','20000000-0000-0000-0000-000000000009','20000000-0000-0000-0000-000000000006',500,'00000000-0000-0000-0000-000000000040');

DO $billing$ BEGIN
 IF (SELECT total FROM billing_documents WHERE id='20000000-0000-0000-0000-000000000006') <> 1000 THEN RAISE EXCEPTION 'Document totals were not recalculated.'; END IF;
 IF (SELECT sum(amount) FROM advance_applications WHERE final_document_id='20000000-0000-0000-0000-000000000006') <> 500 THEN RAISE EXCEPTION 'Advance application missing.'; END IF;
 IF (SELECT sum(amount) FROM payment_allocations WHERE document_id='20000000-0000-0000-0000-000000000006') <> 500 THEN RAISE EXCEPTION 'Final invoice payment allocation missing.'; END IF;
 BEGIN
  INSERT INTO advance_applications(id,company_id,final_document_id,advance_document_id,amount,created_by)
  VALUES ('20000000-0000-0000-0000-000000000011','00000000-0000-0000-0000-000000000001','20000000-0000-0000-0000-000000000006','20000000-0000-0000-0000-000000000003',1,'00000000-0000-0000-0000-000000000040');
  RAISE EXCEPTION 'Expected unpaid/used advance to be rejected.';
 EXCEPTION WHEN check_violation THEN NULL; END;
 BEGIN
  DELETE FROM payment_allocations WHERE id='20000000-0000-0000-0000-000000000005';
  RAISE EXCEPTION 'Expected already-applied advance payment allocation to be protected.';
 EXCEPTION WHEN check_violation THEN NULL; END;
 BEGIN
  UPDATE billing_document_items SET unit_price=900,line_net=900,line_total=900
   WHERE id='20000000-0000-0000-0000-000000000007';
  RAISE EXCEPTION 'Expected document total below settlements to be rejected.';
 EXCEPTION WHEN check_violation THEN NULL; END;
END $billing$;

SELECT set_config('app.change_reason','Oprava ceny podle skutečného rozsahu',true);
UPDATE billing_document_items SET unit_price=1100,line_net=1100,line_total=1100
WHERE id='20000000-0000-0000-0000-000000000007';

RESET ROLE;
DO $history$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM billing_document_change_log WHERE document_id='20000000-0000-0000-0000-000000000006' AND entity_type='item' AND reason='Oprava ceny podle skutečného rozsahu') THEN
  RAISE EXCEPTION 'Item change was not recorded with its reason.';
 END IF;
 IF NOT EXISTS(SELECT 1 FROM audit_logs WHERE entity='billing_document_item' AND entity_id='20000000-0000-0000-0000-000000000007') THEN
  RAISE EXCEPTION 'Item edit was not written to the audit log.';
 END IF;
END $history$;
ROLLBACK;
