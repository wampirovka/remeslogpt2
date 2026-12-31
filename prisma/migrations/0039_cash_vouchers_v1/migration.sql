-- Cash vouchers V1: every cash transaction gets exactly one numbered receipt/payment voucher.
CREATE TYPE "CashVoucherType" AS ENUM ('receipt','payment');

INSERT INTO permissions(code,description) VALUES
 ('finance.vouchers.view','Zobrazit pokladní doklady'),
 ('finance.vouchers.manage','Opravovat údaje pokladních dokladů')
ON CONFLICT(code) DO NOTHING;

CREATE TABLE cash_voucher_sequences (
 company_id uuid NOT NULL REFERENCES companies(id) ON DELETE RESTRICT,
 voucher_type "CashVoucherType" NOT NULL,
 year integer NOT NULL CHECK(year BETWEEN 2000 AND 2200),
 next_number integer NOT NULL DEFAULT 1 CHECK(next_number > 0),
 PRIMARY KEY(company_id,voucher_type,year)
);

CREATE TABLE cash_vouchers (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 company_id uuid NOT NULL,
 movement_id uuid NOT NULL,
 voucher_type "CashVoucherType" NOT NULL,
 voucher_number varchar(40) NOT NULL,
 issued_on date NOT NULL,
 amount numeric(14,2) NOT NULL CHECK(amount > 0),
 currency char(3) NOT NULL CHECK(currency ~ '^[A-Z]{3}$'),
 counterparty varchar(200),
 purpose varchar(500),
 reverses_voucher_id uuid,
 created_by uuid NOT NULL,
 created_at timestamptz(3) NOT NULL DEFAULT now(),
 CONSTRAINT cash_vouchers_company_id_id_uq UNIQUE(company_id,id),
 CONSTRAINT cash_vouchers_movement_uq UNIQUE(company_id,movement_id),
 CONSTRAINT cash_vouchers_number_uq UNIQUE(company_id,voucher_number),
 CONSTRAINT cash_vouchers_movement_fk FOREIGN KEY(company_id,movement_id)
   REFERENCES financial_movements(company_id,id) ON DELETE RESTRICT,
 CONSTRAINT cash_vouchers_original_fk FOREIGN KEY(company_id,reverses_voucher_id)
   REFERENCES cash_vouchers(company_id,id) ON DELETE RESTRICT,
 CONSTRAINT cash_vouchers_creator_fk FOREIGN KEY(company_id,created_by)
   REFERENCES memberships(company_id,id) ON DELETE RESTRICT
);
CREATE INDEX cash_vouchers_date_idx ON cash_vouchers(company_id,issued_on DESC,created_at DESC);

CREATE TABLE cash_voucher_change_log (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 company_id uuid NOT NULL,
 voucher_id uuid NOT NULL,
 changed_by uuid NOT NULL,
 changed_at timestamptz(3) NOT NULL DEFAULT now(),
 reason varchar(1000) NOT NULL,
 before_data jsonb NOT NULL,
 after_data jsonb NOT NULL,
 CONSTRAINT cash_voucher_change_log_voucher_fk FOREIGN KEY(company_id,voucher_id)
   REFERENCES cash_vouchers(company_id,id) ON DELETE RESTRICT,
 CONSTRAINT cash_voucher_change_log_actor_fk FOREIGN KEY(company_id,changed_by)
   REFERENCES memberships(company_id,id) ON DELETE RESTRICT
);
CREATE INDEX cash_voucher_change_log_lookup_idx ON cash_voucher_change_log(company_id,voucher_id,changed_at DESC);

ALTER TABLE cash_voucher_sequences ENABLE ROW LEVEL SECURITY;
ALTER TABLE cash_voucher_sequences FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON cash_voucher_sequences USING(company_id=app_company()) WITH CHECK(company_id=app_company());
ALTER TABLE cash_vouchers ENABLE ROW LEVEL SECURITY;
ALTER TABLE cash_vouchers FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON cash_vouchers USING(company_id=app_company()) WITH CHECK(company_id=app_company());
ALTER TABLE cash_voucher_change_log ENABLE ROW LEVEL SECURITY;
ALTER TABLE cash_voucher_change_log FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON cash_voucher_change_log USING(company_id=app_company()) WITH CHECK(company_id=app_company());

REVOKE ALL ON cash_voucher_sequences,cash_vouchers,cash_voucher_change_log FROM remeslo_app;
GRANT SELECT,UPDATE ON cash_vouchers TO remeslo_app;
GRANT SELECT ON cash_voucher_change_log TO remeslo_app;

CREATE FUNCTION create_cash_voucher_for_movement()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE
 v_account_type "FinanceAccountType";
 v_type "CashVoucherType";
 v_year integer;
 v_number integer;
 v_prefix text;
 v_original_voucher uuid;
 v_user uuid;
BEGIN
 SELECT account_type INTO v_account_type FROM finance_accounts
  WHERE company_id=NEW.company_id AND id=NEW.account_id;
 IF v_account_type IS DISTINCT FROM 'cash' OR NEW.movement_kind='opening' THEN
   RETURN NEW;
 END IF;
 v_type := CASE WHEN NEW.direction='income' THEN 'receipt'::"CashVoucherType" ELSE 'payment'::"CashVoucherType" END;
 v_year := EXTRACT(YEAR FROM NEW.occurred_on)::integer;
 v_prefix := CASE WHEN v_type='receipt' THEN 'PPD' ELSE 'VPD' END;
 INSERT INTO cash_voucher_sequences(company_id,voucher_type,year,next_number)
 VALUES(NEW.company_id,v_type,v_year,2)
 ON CONFLICT(company_id,voucher_type,year)
 DO UPDATE SET next_number=cash_voucher_sequences.next_number+1
 RETURNING next_number-1 INTO v_number;
 IF NEW.movement_kind='reversal' THEN
   SELECT id INTO v_original_voucher FROM cash_vouchers
    WHERE company_id=NEW.company_id AND movement_id=NEW.reverses_movement_id;
 END IF;
 SELECT user_id INTO v_user FROM memberships
  WHERE company_id=NEW.company_id AND id=NEW.created_by;
 INSERT INTO cash_vouchers(company_id,movement_id,voucher_type,voucher_number,issued_on,amount,currency,
   counterparty,purpose,reverses_voucher_id,created_by)
 VALUES(NEW.company_id,NEW.id,v_type,v_prefix||'-'||v_year||'-'||lpad(v_number::text,4,'0'),
   NEW.occurred_on,NEW.amount,NEW.currency,NEW.counterparty,NEW.description,v_original_voucher,NEW.created_by)
 RETURNING id INTO v_original_voucher;
 IF v_user IS NOT NULL THEN
   INSERT INTO audit_logs(id,company_id,user_id,action,entity,entity_id,data)
   VALUES(gen_random_uuid(),NEW.company_id,v_user,'finance.cash_voucher_created','cash_voucher',v_original_voucher,
     jsonb_build_object('movementId',NEW.id,'voucherType',v_type,'voucherNumber',v_prefix||'-'||v_year||'-'||lpad(v_number::text,4,'0')));
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER financial_movement_cash_voucher AFTER INSERT ON financial_movements
 FOR EACH ROW EXECUTE FUNCTION create_cash_voucher_for_movement();

CREATE FUNCTION guard_cash_voucher_update()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE v_reason text; v_membership uuid; v_user uuid;
BEGIN
 IF ROW(NEW.id,NEW.company_id,NEW.movement_id,NEW.voucher_type,NEW.voucher_number,NEW.issued_on,
   NEW.amount,NEW.currency,NEW.reverses_voucher_id,NEW.created_by,NEW.created_at)
   IS DISTINCT FROM ROW(OLD.id,OLD.company_id,OLD.movement_id,OLD.voucher_type,OLD.voucher_number,OLD.issued_on,
   OLD.amount,OLD.currency,OLD.reverses_voucher_id,OLD.created_by,OLD.created_at) THEN
   RAISE EXCEPTION 'Cash voucher financial identity is immutable; reverse the movement instead.' USING ERRCODE='55000';
 END IF;
 IF ROW(NEW.counterparty,NEW.purpose) IS NOT DISTINCT FROM ROW(OLD.counterparty,OLD.purpose) THEN
   RETURN NEW;
 END IF;
 v_reason := nullif(current_setting('app.change_reason',true),'');
 IF v_reason IS NULL OR length(v_reason)<5 THEN
   RAISE EXCEPTION 'A cash voucher correction reason of at least five characters is required.' USING ERRCODE='23514';
 END IF;
 SELECT id,user_id INTO v_membership,v_user FROM memberships
  WHERE company_id=OLD.company_id AND user_id=app_user() AND status='active' LIMIT 1;
 IF v_membership IS NULL THEN RAISE EXCEPTION 'Active membership required.' USING ERRCODE='42501'; END IF;
 INSERT INTO cash_voucher_change_log(company_id,voucher_id,changed_by,reason,before_data,after_data)
 VALUES(OLD.company_id,OLD.id,v_membership,v_reason,
   jsonb_build_object('counterparty',OLD.counterparty,'purpose',OLD.purpose),
   jsonb_build_object('counterparty',NEW.counterparty,'purpose',NEW.purpose));
 INSERT INTO audit_logs(id,company_id,user_id,action,entity,entity_id,data)
 VALUES(gen_random_uuid(),OLD.company_id,v_user,'finance.cash_voucher_corrected','cash_voucher',OLD.id,
   jsonb_build_object('reason',v_reason,'before',jsonb_build_object('counterparty',OLD.counterparty,'purpose',OLD.purpose),
   'after',jsonb_build_object('counterparty',NEW.counterparty,'purpose',NEW.purpose)));
 RETURN NEW;
END $$;
CREATE TRIGGER cash_vouchers_guard BEFORE UPDATE ON cash_vouchers
 FOR EACH ROW EXECUTE FUNCTION guard_cash_voucher_update();
CREATE FUNCTION prevent_cash_voucher_delete()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'Cash vouchers cannot be deleted.' USING ERRCODE='55000'; END $$;
CREATE TRIGGER cash_vouchers_no_delete BEFORE DELETE ON cash_vouchers
 FOR EACH ROW EXECUTE FUNCTION prevent_cash_voucher_delete();
