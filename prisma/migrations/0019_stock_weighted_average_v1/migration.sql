-- Moving weighted-average valuation for internal job costing.
-- The amount is an explicit internal CZK valuation, not a tax or VAT calculation.
ALTER TABLE stock_movement_lines
  ADD COLUMN cost_total_czk numeric(14,2);

ALTER TABLE stock_movement_lines
  ADD CONSTRAINT stock_movement_lines_cost_total_chk
  CHECK (cost_total_czk IS NULL OR cost_total_czk >= 0);

CREATE TABLE stock_valuation_balances (
  company_id uuid NOT NULL,
  material_id uuid NOT NULL,
  location_id uuid NOT NULL,
  quantity_on_hand numeric(14,3) NOT NULL DEFAULT 0,
  value_on_hand_czk numeric(14,2) NOT NULL DEFAULT 0,
  is_complete boolean NOT NULL DEFAULT true,
  CONSTRAINT stock_valuation_balances_pk PRIMARY KEY (company_id, material_id, location_id),
  CONSTRAINT stock_valuation_balances_material_fk
    FOREIGN KEY (company_id, material_id) REFERENCES materials(company_id, id) ON DELETE RESTRICT,
  CONSTRAINT stock_valuation_balances_location_fk
    FOREIGN KEY (company_id, location_id) REFERENCES stock_locations(company_id, id) ON DELETE RESTRICT,
  CONSTRAINT stock_valuation_balances_quantity_chk CHECK (quantity_on_hand >= 0),
  CONSTRAINT stock_valuation_balances_value_chk CHECK (value_on_hand_czk >= 0),
  CONSTRAINT stock_valuation_balances_zero_chk CHECK (
    quantity_on_hand <> 0 OR value_on_hand_czk = 0
  )
);

ALTER TABLE stock_valuation_balances ENABLE ROW LEVEL SECURITY;
ALTER TABLE stock_valuation_balances FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON stock_valuation_balances
  USING (company_id = app_company())
  WITH CHECK (company_id = app_company());

-- Existing stock has quantities but no reliable CZK valuation. Keep it explicitly incomplete.
INSERT INTO stock_valuation_balances (
  company_id, material_id, location_id, quantity_on_hand, value_on_hand_czk, is_complete
)
SELECT
  company_id,
  material_id,
  location_id,
  SUM(CASE WHEN direction = 'in' THEN quantity ELSE -quantity END),
  0,
  false
FROM stock_movement_lines
GROUP BY company_id, material_id, location_id
HAVING SUM(CASE WHEN direction = 'in' THEN quantity ELSE -quantity END) > 0;

REVOKE ALL ON stock_valuation_balances FROM remeslo_app;
GRANT SELECT ON stock_valuation_balances TO remeslo_app;

CREATE FUNCTION apply_stock_weighted_average()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  movement_kind "StockMovementType";
  balance stock_valuation_balances%ROWTYPE;
  average_unit_cost numeric;
  remaining_quantity numeric;
BEGIN
  SELECT movement_type INTO movement_kind
  FROM stock_movements
  WHERE company_id = NEW.company_id AND id = NEW.movement_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Stock movement not found for valuation' USING ERRCODE = '23503';
  END IF;

  INSERT INTO stock_valuation_balances (
    company_id, material_id, location_id, quantity_on_hand, value_on_hand_czk, is_complete
  ) VALUES (NEW.company_id, NEW.material_id, NEW.location_id, 0, 0, true)
  ON CONFLICT (company_id, material_id, location_id) DO NOTHING;

  SELECT * INTO balance
  FROM stock_valuation_balances
  WHERE company_id = NEW.company_id
    AND material_id = NEW.material_id
    AND location_id = NEW.location_id
  FOR UPDATE;

  IF movement_kind = 'receipt' THEN
    IF NEW.cost_total_czk IS NULL THEN
      balance.is_complete := false;
    ELSIF balance.is_complete THEN
      balance.value_on_hand_czk := balance.value_on_hand_czk + NEW.cost_total_czk;
    ELSE
      -- A priced receipt does not repair previously unvalued stock.
      balance.value_on_hand_czk := balance.value_on_hand_czk + NEW.cost_total_czk;
    END IF;
    balance.quantity_on_hand := balance.quantity_on_hand + NEW.quantity;

  ELSIF movement_kind = 'consumption' OR movement_kind = 'adjustment_out' THEN
    remaining_quantity := balance.quantity_on_hand - NEW.quantity;
    IF balance.is_complete AND balance.quantity_on_hand > 0 THEN
      IF remaining_quantity = 0 THEN
        NEW.cost_total_czk := balance.value_on_hand_czk;
      ELSE
        average_unit_cost := balance.value_on_hand_czk / balance.quantity_on_hand;
        NEW.cost_total_czk := round(average_unit_cost * NEW.quantity, 2);
      END IF;
      balance.value_on_hand_czk := GREATEST(0, balance.value_on_hand_czk - NEW.cost_total_czk);
    ELSE
      NEW.cost_total_czk := NULL;
    END IF;
    balance.quantity_on_hand := remaining_quantity;
    IF remaining_quantity = 0 THEN
      balance.value_on_hand_czk := 0;
      balance.is_complete := true;
    END IF;

  ELSIF movement_kind = 'return' THEN
    IF balance.is_complete AND balance.quantity_on_hand > 0 THEN
      average_unit_cost := balance.value_on_hand_czk / balance.quantity_on_hand;
      NEW.cost_total_czk := round(average_unit_cost * NEW.quantity, 2);
      balance.value_on_hand_czk := balance.value_on_hand_czk + NEW.cost_total_czk;
    ELSE
      NEW.cost_total_czk := NULL;
      balance.is_complete := false;
    END IF;
    balance.quantity_on_hand := balance.quantity_on_hand + NEW.quantity;

  ELSIF movement_kind = 'adjustment_in' THEN
    IF NEW.cost_total_czk IS NULL THEN
      balance.is_complete := false;
    ELSE
      balance.value_on_hand_czk := balance.value_on_hand_czk + NEW.cost_total_czk;
    END IF;
    balance.quantity_on_hand := balance.quantity_on_hand + NEW.quantity;
  END IF;

  UPDATE stock_valuation_balances
  SET quantity_on_hand = balance.quantity_on_hand,
      value_on_hand_czk = balance.value_on_hand_czk,
      is_complete = balance.is_complete
  WHERE company_id = NEW.company_id
    AND material_id = NEW.material_id
    AND location_id = NEW.location_id;

  RETURN NEW;
END;
$$;

-- PostgreSQL fires same-timing triggers alphabetically. The existing guard locks the
-- material and validates stock quantity first; valuation then updates the locked balance.
CREATE TRIGGER stock_movement_line_valuation_trg
BEFORE INSERT ON stock_movement_lines
FOR EACH ROW EXECUTE FUNCTION apply_stock_weighted_average();

