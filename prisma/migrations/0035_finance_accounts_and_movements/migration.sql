-- Finance V1 foundation: accounts, categories and immutable cash/bank ledger.
CREATE TYPE "FinanceAccountType" AS ENUM ('bank','cash');
CREATE TYPE "FinancialDirection" AS ENUM ('income','expense');
CREATE TYPE "FinanceTaxTreatment" AS ENUM ('unknown','deductible','non_deductible');
CREATE TYPE "FinancialMovementKind" AS ENUM ('opening','transaction','reversal');

INSERT INTO permissions(code,description) VALUES
 ('finance.view','Zobrazit finanční přehled'),
 ('finance.accounts.manage','Spravovat bankovní účty a pokladny'),
 ('finance.categories.manage','Spravovat finanční kategorie'),
 ('finance.movements.create','Evidovat příjmy a výdaje')
ON CONFLICT (code) DO NOTHING;

CREATE TABLE finance_accounts (
 id uuid PRIMARY KEY,
 company_id uuid NOT NULL REFERENCES companies(id) ON DELETE RESTRICT,
 account_type "FinanceAccountType" NOT NULL,
 name varchar(120) NOT NULL,
 currency char(3) NOT NULL DEFAULT 'CZK' CHECK (currency ~ '^[A-Z]{3}$'),
 bank_account_number varchar(64),
 bank_code varchar(8),
 iban varchar(34),
 is_active boolean NOT NULL DEFAULT true,
 created_by uuid NOT NULL,
 created_at timestamptz(3) NOT NULL DEFAULT now(),
 CONSTRAINT finance_accounts_company_id_id_uq UNIQUE(company_id,id),
 CONSTRAINT finance_accounts_creator_fk FOREIGN KEY(company_id,created_by)
   REFERENCES memberships(company_id,id) ON DELETE RESTRICT,
 CONSTRAINT finance_accounts_bank_fields_chk CHECK (
   account_type='cash' OR
   (bank_account_number IS NOT NULL OR iban IS NOT NULL)
 )
);
CREATE INDEX finance_accounts_company_active_idx ON finance_accounts(company_id,is_active,account_type);

CREATE TABLE finance_categories (
 id uuid PRIMARY KEY,
 company_id uuid NOT NULL REFERENCES companies(id) ON DELETE RESTRICT,
 direction "FinancialDirection" NOT NULL,
 code varchar(40) NOT NULL,
 name varchar(120) NOT NULL,
 tax_treatment "FinanceTaxTreatment" NOT NULL DEFAULT 'unknown',
 is_active boolean NOT NULL DEFAULT true,
 created_by uuid NOT NULL,
 created_at timestamptz(3) NOT NULL DEFAULT now(),
 CONSTRAINT finance_categories_company_id_id_uq UNIQUE(company_id,id),
 CONSTRAINT finance_categories_company_direction_code_uq UNIQUE(company_id,direction,code),
 CONSTRAINT finance_categories_creator_fk FOREIGN KEY(company_id,created_by)
   REFERENCES memberships(company_id,id) ON DELETE RESTRICT
);
CREATE INDEX finance_categories_company_active_idx ON finance_categories(company_id,direction,is_active);

CREATE TABLE financial_movements (
 id uuid PRIMARY KEY,
 company_id uuid NOT NULL REFERENCES companies(id) ON DELETE RESTRICT,
 account_id uuid NOT NULL,
 direction "FinancialDirection" NOT NULL,
 movement_kind "FinancialMovementKind" NOT NULL DEFAULT 'transaction',
 occurred_on date NOT NULL,
 amount numeric(14,2) NOT NULL CHECK(amount > 0),
 currency char(3) NOT NULL CHECK(currency ~ '^[A-Z]{3}$'),
 category_id uuid,
 counterparty varchar(200),
 description varchar(500),
 external_reference varchar(120),
 reverses_movement_id uuid,
 created_by uuid NOT NULL,
 created_at timestamptz(3) NOT NULL DEFAULT now(),
 CONSTRAINT financial_movements_company_id_id_uq UNIQUE(company_id,id),
 CONSTRAINT financial_movements_account_fk FOREIGN KEY(company_id,account_id)
   REFERENCES finance_accounts(company_id,id) ON DELETE RESTRICT,
 CONSTRAINT financial_movements_category_fk FOREIGN KEY(company_id,category_id)
   REFERENCES finance_categories(company_id,id) ON DELETE RESTRICT,
 CONSTRAINT financial_movements_creator_fk FOREIGN KEY(company_id,created_by)
   REFERENCES memberships(company_id,id) ON DELETE RESTRICT,
 CONSTRAINT financial_movements_reversal_fk FOREIGN KEY(company_id,reverses_movement_id)
   REFERENCES financial_movements(company_id,id) ON DELETE RESTRICT,
 CONSTRAINT financial_movements_kind_chk CHECK (
   (movement_kind='reversal' AND reverses_movement_id IS NOT NULL)
   OR (movement_kind<>'reversal' AND reverses_movement_id IS NULL)
 )
);
CREATE UNIQUE INDEX financial_movements_one_opening_uq
 ON financial_movements(company_id,account_id) WHERE movement_kind='opening';
CREATE UNIQUE INDEX financial_movements_one_reversal_uq
 ON financial_movements(company_id,reverses_movement_id) WHERE reverses_movement_id IS NOT NULL;
CREATE INDEX financial_movements_account_date_idx
 ON financial_movements(company_id,account_id,occurred_on DESC,created_at DESC);
CREATE INDEX financial_movements_category_date_idx
 ON financial_movements(company_id,category_id,occurred_on DESC);

ALTER TABLE finance_accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE finance_accounts FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON finance_accounts USING(company_id=app_company()) WITH CHECK(company_id=app_company());
ALTER TABLE finance_categories ENABLE ROW LEVEL SECURITY;
ALTER TABLE finance_categories FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON finance_categories USING(company_id=app_company()) WITH CHECK(company_id=app_company());
ALTER TABLE financial_movements ENABLE ROW LEVEL SECURITY;
ALTER TABLE financial_movements FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON financial_movements USING(company_id=app_company()) WITH CHECK(company_id=app_company());

REVOKE ALL ON finance_accounts,finance_categories,financial_movements FROM remeslo_app;
GRANT SELECT,INSERT,UPDATE ON finance_accounts TO remeslo_app;
GRANT SELECT,INSERT,UPDATE ON finance_categories TO remeslo_app;
GRANT SELECT,INSERT ON financial_movements TO remeslo_app;

CREATE FUNCTION guard_financial_account_mutation()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'Finance accounts cannot be deleted.' USING ERRCODE='55000'; END IF;
 IF TG_OP='UPDATE' AND ROW(NEW.id,NEW.company_id,NEW.account_type,NEW.name,NEW.currency,
   NEW.bank_account_number,NEW.bank_code,NEW.iban,NEW.created_by,NEW.created_at)
   IS DISTINCT FROM ROW(OLD.id,OLD.company_id,OLD.account_type,OLD.name,OLD.currency,
   OLD.bank_account_number,OLD.bank_code,OLD.iban,OLD.created_by,OLD.created_at) THEN
   RAISE EXCEPTION 'Finance account identity is immutable.' USING ERRCODE='55000';
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER finance_accounts_guard BEFORE UPDATE OR DELETE ON finance_accounts
 FOR EACH ROW EXECUTE FUNCTION guard_financial_account_mutation();

CREATE FUNCTION guard_finance_category_mutation()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'Finance categories cannot be deleted.' USING ERRCODE='55000'; END IF;
 IF TG_OP='UPDATE' AND ROW(NEW.id,NEW.company_id,NEW.direction,NEW.code,NEW.name,
   NEW.tax_treatment,NEW.created_by,NEW.created_at)
   IS DISTINCT FROM ROW(OLD.id,OLD.company_id,OLD.direction,OLD.code,OLD.name,
   OLD.tax_treatment,OLD.created_by,OLD.created_at) THEN
   RAISE EXCEPTION 'Finance category identity is immutable.' USING ERRCODE='55000';
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER finance_categories_guard BEFORE UPDATE OR DELETE ON finance_categories
 FOR EACH ROW EXECUTE FUNCTION guard_finance_category_mutation();

CREATE FUNCTION guard_financial_movement_insert()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE v_currency char(3); v_original financial_movements%ROWTYPE; v_category_direction "FinancialDirection";
BEGIN
 SELECT currency INTO v_currency FROM finance_accounts
  WHERE company_id=NEW.company_id AND id=NEW.account_id AND is_active=true FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Active finance account is required.' USING ERRCODE='23514'; END IF;
 IF NEW.currency<>v_currency THEN RAISE EXCEPTION 'Movement currency must match account currency.' USING ERRCODE='23514'; END IF;
 IF NEW.category_id IS NOT NULL THEN
   SELECT direction INTO v_category_direction FROM finance_categories
    WHERE company_id=NEW.company_id AND id=NEW.category_id AND is_active=true;
   IF NOT FOUND OR v_category_direction<>NEW.direction THEN
     RAISE EXCEPTION 'Active category must match movement direction.' USING ERRCODE='23514';
   END IF;
 END IF;
 IF NEW.movement_kind='opening' AND EXISTS (
   SELECT 1 FROM financial_movements WHERE company_id=NEW.company_id
    AND account_id=NEW.account_id AND movement_kind='opening'
 ) THEN RAISE EXCEPTION 'Opening balance already exists for this account.' USING ERRCODE='23505'; END IF;
 IF NEW.movement_kind='reversal' THEN
   SELECT * INTO v_original FROM financial_movements
    WHERE company_id=NEW.company_id AND id=NEW.reverses_movement_id FOR UPDATE;
   IF NOT FOUND OR v_original.account_id<>NEW.account_id OR v_original.amount<>NEW.amount
      OR v_original.currency<>NEW.currency OR v_original.direction=NEW.direction
      OR v_original.movement_kind='reversal' THEN
     RAISE EXCEPTION 'Reversal must exactly reverse one original movement in the same account.' USING ERRCODE='23514';
   END IF;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER financial_movements_insert_guard BEFORE INSERT ON financial_movements
 FOR EACH ROW EXECUTE FUNCTION guard_financial_movement_insert();

CREATE FUNCTION prevent_financial_movement_mutation()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'Financial movements are immutable; record a reversal.' USING ERRCODE='55000'; END $$;
CREATE TRIGGER financial_movements_immutable BEFORE UPDATE OR DELETE ON financial_movements
 FOR EACH ROW EXECUTE FUNCTION prevent_financial_movement_mutation();
CREATE TRIGGER financial_movements_no_truncate BEFORE TRUNCATE ON financial_movements
 FOR EACH STATEMENT EXECUTE FUNCTION prevent_financial_movement_mutation();
