-- Link each job material return to the exact original consumption line.
ALTER TABLE stock_movement_lines ADD COLUMN reverses_line_id uuid;
ALTER TABLE stock_movement_lines ADD CONSTRAINT stock_return_origin_fk
  FOREIGN KEY (company_id, reverses_line_id)
  REFERENCES stock_movement_lines(company_id, id) ON DELETE RESTRICT;
CREATE INDEX stock_lines_company_reverses_line_idx
  ON stock_movement_lines(company_id, reverses_line_id)
  WHERE reverses_line_id IS NOT NULL;

CREATE FUNCTION prepare_linked_stock_return()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  origin stock_movement_lines%ROWTYPE;
  origin_kind "StockMovementType";
  movement_kind "StockMovementType";
  returned_quantity numeric;
  returned_cost numeric;
BEGIN
  SELECT movement_type INTO movement_kind
  FROM stock_movements
  WHERE company_id = NEW.company_id AND id = NEW.movement_id;
  IF movement_kind <> 'return' THEN
    IF NEW.reverses_line_id IS NOT NULL THEN
      RAISE EXCEPTION 'Only return movements may reference an original consumption line.' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.reverses_line_id IS NULL THEN
    RAISE EXCEPTION 'A job material return must reference its original consumption line.' USING ERRCODE = '23514';
  END IF;

  SELECT sml.* INTO origin
  FROM stock_movement_lines sml
  WHERE sml.company_id = NEW.company_id AND sml.id = NEW.reverses_line_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Original consumption line not found.' USING ERRCODE = '23503';
  END IF;

  SELECT sm.movement_type INTO origin_kind
  FROM stock_movements sm
  WHERE sm.company_id = origin.company_id AND sm.id = origin.movement_id;

  IF origin_kind <> 'consumption' OR origin.direction <> 'out'
     OR origin.job_id IS DISTINCT FROM NEW.job_id
     OR origin.material_id <> NEW.material_id
     OR origin.location_id <> NEW.location_id
     OR NEW.direction <> 'in' OR NEW.purchase_item_id IS NOT NULL THEN
    RAISE EXCEPTION 'Return must match the original consumption line, job, material and location.' USING ERRCODE = '23514';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM stock_movement_lines legacy_return
    JOIN stock_movements legacy_movement
      ON legacy_movement.company_id = legacy_return.company_id AND legacy_movement.id = legacy_return.movement_id
    WHERE legacy_return.company_id = NEW.company_id
      AND legacy_return.job_id = NEW.job_id
      AND legacy_return.material_id = NEW.material_id
      AND legacy_movement.movement_type = 'return'
      AND legacy_return.reverses_line_id IS NULL
  ) THEN
    RAISE EXCEPTION 'Legacy unlinked returns for this job/material must be reconciled first.' USING ERRCODE = '23514';
  END IF;

  SELECT COALESCE(SUM(quantity), 0), COALESCE(SUM(cost_total_czk), 0)
    INTO returned_quantity, returned_cost
  FROM stock_movement_lines
  WHERE company_id = NEW.company_id AND reverses_line_id = origin.id;

  IF returned_quantity + NEW.quantity > origin.quantity THEN
    RAISE EXCEPTION 'Return quantity exceeds the remaining quantity of the original consumption line.' USING ERRCODE = '23514';
  END IF;

  IF origin.cost_total_czk IS NULL THEN
    NEW.cost_total_czk := NULL;
  ELSIF returned_quantity + NEW.quantity = origin.quantity THEN
    NEW.cost_total_czk := origin.cost_total_czk - returned_cost;
  ELSE
    NEW.cost_total_czk := round(origin.cost_total_czk * NEW.quantity / origin.quantity, 2);
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER stock_movement_line_return_cost_trg
BEFORE INSERT ON stock_movement_lines
FOR EACH ROW EXECUTE FUNCTION prepare_linked_stock_return();

CREATE OR REPLACE FUNCTION apply_stock_weighted_average()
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

  SELECT * INTO balance FROM stock_valuation_balances
  WHERE company_id = NEW.company_id AND material_id = NEW.material_id AND location_id = NEW.location_id
  FOR UPDATE;

  IF movement_kind = 'receipt' THEN
    IF NEW.cost_total_czk IS NULL THEN
      balance.is_complete := false;
    ELSE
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
    IF NEW.reverses_line_id IS NOT NULL AND NEW.cost_total_czk IS NOT NULL THEN
      balance.value_on_hand_czk := balance.value_on_hand_czk + NEW.cost_total_czk;
    ELSIF NEW.reverses_line_id IS NOT NULL THEN
      NEW.cost_total_czk := NULL;
      balance.is_complete := false;
    ELSIF balance.is_complete AND balance.quantity_on_hand > 0 THEN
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
  WHERE company_id = NEW.company_id AND material_id = NEW.material_id AND location_id = NEW.location_id;
  RETURN NEW;
END;
$$;
