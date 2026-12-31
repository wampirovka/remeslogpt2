-- Finance ledger invariants. Run after dev seed as database owner.
BEGIN;
SELECT set_config('app.user_id','00000000-0000-0000-0000-000000000020',true);
SELECT set_config('app.company_id','00000000-0000-0000-0000-000000000001',true);
SET LOCAL ROLE remeslo_app;

INSERT INTO finance_accounts(id,company_id,account_type,name,currency,created_by)
VALUES ('10000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000001','cash','Testovací pokladna','CZK','00000000-0000-0000-0000-000000000040');
INSERT INTO finance_categories(id,company_id,direction,code,name,tax_treatment,created_by)
VALUES ('10000000-0000-0000-0000-000000000002','00000000-0000-0000-0000-000000000001','income','service','Služby','unknown','00000000-0000-0000-0000-000000000040');
INSERT INTO financial_movements(id,company_id,account_id,direction,movement_kind,occurred_on,amount,currency,created_by,description)
VALUES ('10000000-0000-0000-0000-000000000003','00000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000001','income','opening','2026-01-01',1000,'CZK','00000000-0000-0000-0000-000000000040','Počáteční zůstatek');
INSERT INTO financial_movements(id,company_id,account_id,direction,movement_kind,occurred_on,amount,currency,category_id,created_by)
VALUES ('10000000-0000-0000-0000-000000000004','00000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000001','income','transaction','2026-01-02',250,'CZK','10000000-0000-0000-0000-000000000002','00000000-0000-0000-0000-000000000040');
INSERT INTO financial_movements(id,company_id,account_id,direction,movement_kind,occurred_on,amount,currency,reverses_movement_id,reversal_reason,created_by)
VALUES ('10000000-0000-0000-0000-000000000007','00000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000001','expense','reversal','2026-01-03',250,'CZK','10000000-0000-0000-0000-000000000004','Duplicitní platba','00000000-0000-0000-0000-000000000040');

RESET ROLE;
DO $finance$ BEGIN
 IF (SELECT count(*) FROM cash_vouchers WHERE company_id='00000000-0000-0000-0000-000000000001') <> 2 THEN RAISE EXCEPTION 'Cash transactions and reversals must each create one voucher.'; END IF;
 IF NOT EXISTS (SELECT 1 FROM cash_vouchers WHERE movement_id='10000000-0000-0000-0000-000000000004' AND voucher_number='PPD-2026-0001' AND voucher_type='receipt') THEN RAISE EXCEPTION 'Cash receipt voucher numbering is incorrect.'; END IF;
 IF NOT EXISTS (SELECT 1 FROM cash_vouchers v JOIN cash_vouchers original ON original.id=v.reverses_voucher_id WHERE v.movement_id='10000000-0000-0000-0000-000000000007' AND v.voucher_number='VPD-2026-0001' AND original.movement_id='10000000-0000-0000-0000-000000000004') THEN RAISE EXCEPTION 'Cash reversal voucher must link to the original voucher.'; END IF;
 PERFORM set_config('app.change_reason','Oprava účelu platby',true);
 UPDATE cash_vouchers SET purpose='Opravený účel' WHERE movement_id='10000000-0000-0000-0000-000000000004';
 IF (SELECT count(*) FROM cash_voucher_change_log WHERE voucher_id=(SELECT id FROM cash_vouchers WHERE movement_id='10000000-0000-0000-0000-000000000004')) <> 1 THEN RAISE EXCEPTION 'Cash voucher correction must be logged.'; END IF;

 IF (SELECT sum(CASE WHEN direction='income' THEN amount ELSE -amount END) FROM financial_movements
     WHERE company_id='00000000-0000-0000-0000-000000000001' AND account_id='10000000-0000-0000-0000-000000000001' ) <> 1000
 THEN RAISE EXCEPTION 'Finance account balance projection is incorrect after reversal'; END IF;
 BEGIN
  UPDATE financial_movements SET amount=999 WHERE id='10000000-0000-0000-0000-000000000004';
  RAISE EXCEPTION 'Expected immutable movement update to fail';
 EXCEPTION WHEN SQLSTATE '55000' THEN NULL; END;
 BEGIN
  INSERT INTO financial_movements(id,company_id,account_id,direction,movement_kind,occurred_on,amount,currency,created_by)
  VALUES ('10000000-0000-0000-0000-000000000005','00000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000001','income','opening','2026-01-01',10,'CZK','00000000-0000-0000-0000-000000000040');
  RAISE EXCEPTION 'Expected duplicate opening balance to fail';
 EXCEPTION WHEN unique_violation THEN NULL; END;
 BEGIN
  INSERT INTO financial_movements(id,company_id,account_id,direction,movement_kind,occurred_on,amount,currency,reverses_movement_id,reversal_reason,created_by)
  VALUES ('10000000-0000-0000-0000-000000000008','00000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000001','expense','reversal','2026-01-04',250,'CZK','10000000-0000-0000-0000-000000000004','Druhé storno','00000000-0000-0000-0000-000000000040');
  RAISE EXCEPTION 'Expected a second reversal of one movement to fail.';
 EXCEPTION WHEN unique_violation THEN NULL; END;
 BEGIN
  INSERT INTO financial_movements(id,company_id,account_id,direction,movement_kind,occurred_on,amount,currency,reverses_movement_id,reversal_reason,created_by)
  VALUES ('10000000-0000-0000-0000-000000000009','00000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000001','expense','reversal','2026-01-04',250,'CZK','10000000-0000-0000-0000-000000000004','Ne','00000000-0000-0000-0000-000000000040');
  RAISE EXCEPTION 'Expected a too-short reversal reason to fail.';
 EXCEPTION WHEN check_violation THEN NULL; END;
 BEGIN
  INSERT INTO financial_movements(id,company_id,account_id,direction,movement_kind,occurred_on,amount,currency,created_by)
  VALUES ('10000000-0000-0000-0000-000000000006','00000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000001','income','transaction','2026-01-03',10,'EUR','00000000-0000-0000-0000-000000000040');
  RAISE EXCEPTION 'Expected account currency mismatch to fail';
 EXCEPTION WHEN check_violation THEN NULL; END;
END $finance$;
ROLLBACK;
