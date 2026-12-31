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
