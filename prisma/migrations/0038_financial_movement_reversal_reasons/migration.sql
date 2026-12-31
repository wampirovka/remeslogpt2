-- Reasoned, one-time reversals for immutable bank and cash movements.
ALTER TABLE financial_movements
 ADD COLUMN reversal_reason varchar(1000),
 ADD CONSTRAINT financial_movements_reversal_reason_chk CHECK (
  (movement_kind='reversal' AND reverses_movement_id IS NOT NULL AND reversal_reason IS NOT NULL AND length(btrim(reversal_reason))>=5)
  OR (movement_kind<>'reversal' AND reverses_movement_id IS NULL AND reversal_reason IS NULL)
 );
CREATE UNIQUE INDEX financial_movements_single_reversal_uq
 ON financial_movements(company_id,reverses_movement_id)
 WHERE movement_kind='reversal' AND reverses_movement_id IS NOT NULL;

INSERT INTO permissions(code,description) VALUES
 ('finance.movements.reverse','Stornovat bankovní a pokladní pohyby')
ON CONFLICT(code) DO NOTHING;

-- The app role intentionally has no UPDATE grant on the immutable ledger.
-- A reversal is serialized by the unique partial index below, so the read must not use FOR UPDATE.
CREATE OR REPLACE FUNCTION guard_financial_movement_insert()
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
   WHERE company_id=NEW.company_id AND id=NEW.reverses_movement_id;
  IF NOT FOUND OR v_original.account_id<>NEW.account_id OR v_original.amount<>NEW.amount
     OR v_original.currency<>NEW.currency OR v_original.direction=NEW.direction
     OR v_original.movement_kind='reversal' THEN
   RAISE EXCEPTION 'Reversal must exactly reverse one original movement in the same account.' USING ERRCODE='23514';
  END IF;
 END IF;
 RETURN NEW;
END $$;
