-- Ověření skladové knihy: příjem, výdej, vratka, záporný stav a neměnnost.
BEGIN;
DO $stock_test$
DECLARE
  company uuid := '00000000-0000-0000-0000-000000000001';
  owner_membership uuid := '00000000-0000-0000-0000-000000000040';
  job uuid := '00000000-0000-0000-0000-000000000050';
  material uuid := '00000000-0000-0000-0000-000000000901';
  location uuid := '00000000-0000-0000-0000-000000000902';
  purchase uuid := '00000000-0000-0000-0000-000000000903';
  item uuid := '00000000-0000-0000-0000-000000000904';
  material2 uuid := '00000000-0000-0000-0000-000000000920';
  purchase2 uuid := '00000000-0000-0000-0000-000000000921';
  item2 uuid := '00000000-0000-0000-0000-000000000922';
  movement uuid;
  cost numeric;
  balance numeric;
BEGIN
  INSERT INTO materials(id, company_id, name, unit)
  VALUES (material, company, 'Testovací materiál', 'ks');
  INSERT INTO stock_locations(id, company_id, name, is_default)
  VALUES (location, company, 'Testovací sklad', true);
  INSERT INTO purchase_documents(id, company_id, supplier_name, total, created_by)
  VALUES (purchase, company, 'Testovací dodavatel', 100, owner_membership);
  INSERT INTO purchase_items(id, company_id, document_id, name, quantity, unit, unit_price, total, material_id)
  VALUES (item, company, purchase, 'Testovací materiál', 5, 'ks', 20, 100, material);

  movement := '00000000-0000-0000-0000-000000000905';
  INSERT INTO stock_movements(id, company_id, movement_type, created_by)
  VALUES (movement, company, 'receipt', owner_membership);
  INSERT INTO stock_movement_lines(id, company_id, movement_id, material_id, location_id, purchase_item_id, direction, quantity, unit_snapshot)
  VALUES ('00000000-0000-0000-0000-000000000906', company, movement, material, location, item, 'in', 5, 'ks');

  -- Příjem nad množství nákupní položky musí být odmítnut.
  BEGIN
    movement := '00000000-0000-0000-0000-000000000907';
    INSERT INTO stock_movements(id, company_id, movement_type, created_by)
    VALUES (movement, company, 'receipt', owner_membership);
    INSERT INTO stock_movement_lines(id, company_id, movement_id, material_id, location_id, purchase_item_id, direction, quantity)
    VALUES ('00000000-0000-0000-0000-000000000908', company, movement, material, location, item, 'in', 0.001);
    RAISE EXCEPTION 'Over-receipt unexpectedly succeeded';
  EXCEPTION WHEN SQLSTATE '23514' THEN NULL;
  END;

  -- Výdej větší než skladový stav musí být odmítnut.
  BEGIN
    movement := '00000000-0000-0000-0000-000000000909';
    INSERT INTO stock_movements(id, company_id, movement_type, created_by)
    VALUES (movement, company, 'consumption', owner_membership);
    INSERT INTO stock_movement_lines(id, company_id, movement_id, material_id, location_id, job_id, direction, quantity)
    VALUES ('00000000-0000-0000-0000-000000000910', company, movement, material, location, job, 'out', 6);
    RAISE EXCEPTION 'Negative stock unexpectedly succeeded';
  EXCEPTION WHEN SQLSTATE '23514' THEN NULL;
  END;

  movement := '00000000-0000-0000-0000-000000000911';
  INSERT INTO stock_movements(id, company_id, movement_type, created_by)
  VALUES (movement, company, 'consumption', owner_membership);
  INSERT INTO stock_movement_lines(id, company_id, movement_id, material_id, location_id, job_id, direction, quantity)
  VALUES ('00000000-0000-0000-0000-000000000912', company, movement, material, location, job, 'out', 2);

  -- Nelze vrátit více materiálu, než bylo na zakázce skutečně spotřebováno.
  BEGIN
    movement := '00000000-0000-0000-0000-000000000913';
    INSERT INTO stock_movements(id, company_id, movement_type, created_by)
    VALUES (movement, company, 'return', owner_membership);
    INSERT INTO stock_movement_lines(id, company_id, movement_id, material_id, location_id, job_id, direction, quantity, reverses_line_id)
    VALUES ('00000000-0000-0000-0000-000000000914', company, movement, material, location, job, 'in', 3, '00000000-0000-0000-0000-000000000912');
    RAISE EXCEPTION 'Excessive return unexpectedly succeeded';
  EXCEPTION WHEN SQLSTATE '23514' THEN NULL;
  END;

  movement := '00000000-0000-0000-0000-000000000915';
  INSERT INTO stock_movements(id, company_id, movement_type, created_by)
  VALUES (movement, company, 'return', owner_membership);
  INSERT INTO stock_movement_lines(id, company_id, movement_id, material_id, location_id, job_id, direction, quantity, reverses_line_id)
  VALUES ('00000000-0000-0000-0000-000000000916', company, movement, material, location, job, 'in', 1, '00000000-0000-0000-0000-000000000912');

  SELECT SUM(CASE WHEN direction = 'in' THEN quantity ELSE -quantity END)
  INTO balance FROM stock_movement_lines
  WHERE company_id = company AND material_id = material AND location_id = location;
  IF balance <> 4 THEN RAISE EXCEPTION 'Expected stock balance 4, got %', balance; END IF;

  -- Vážený průměr: 5 ks za 100 Kč, spotřeba 2 ks = 40 Kč.
  INSERT INTO materials(id, company_id, name, unit)
  VALUES (material2, company, 'Oceňovaný materiál', 'ks');
  INSERT INTO purchase_documents(id, company_id, supplier_name, total, created_by)
  VALUES (purchase2, company, 'Dodavatel 2', 250, owner_membership);
  INSERT INTO purchase_items(id, company_id, document_id, name, quantity, unit, unit_price, total, material_id)
  VALUES (item2, company, purchase2, 'Oceňovaný materiál', 5, 'ks', 50, 250, material2);

  movement := '00000000-0000-0000-0000-000000000923';
  INSERT INTO stock_movements(id, company_id, movement_type, created_by)
  VALUES (movement, company, 'receipt', owner_membership);
  INSERT INTO stock_movement_lines(id, company_id, movement_id, material_id, location_id, purchase_item_id, direction, quantity, cost_total_czk)
  VALUES ('00000000-0000-0000-0000-000000000924', company, movement, material2, location, item2, 'in', 5, 100);

  movement := '00000000-0000-0000-0000-000000000925';
  INSERT INTO stock_movements(id, company_id, movement_type, created_by)
  VALUES (movement, company, 'consumption', owner_membership);
  INSERT INTO stock_movement_lines(id, company_id, movement_id, material_id, location_id, job_id, direction, quantity)
  VALUES ('00000000-0000-0000-0000-000000000926', company, movement, material2, location, job, 'out', 2);
  SELECT cost_total_czk INTO cost FROM stock_movement_lines
  WHERE company_id = company AND id = '00000000-0000-0000-0000-000000000926';
  IF cost <> 40 THEN RAISE EXCEPTION 'Expected first consumption valuation 40 CZK, got %', cost; END IF;

  -- Další příjem 5 ks za 150 Kč: průměr (60 + 150) / 8 = 26,25 Kč/ks.
  INSERT INTO purchase_documents(id, company_id, supplier_name, total, created_by)
  VALUES ('00000000-0000-0000-0000-000000000927', company, 'Dodavatel 3', 150, owner_membership);
  INSERT INTO purchase_items(id, company_id, document_id, name, quantity, unit, unit_price, total, material_id)
  VALUES ('00000000-0000-0000-0000-000000000928', company, '00000000-0000-0000-0000-000000000927', 'Oceňovaný materiál', 5, 'ks', 30, 150, material2);
  movement := '00000000-0000-0000-0000-000000000929';
  INSERT INTO stock_movements(id, company_id, movement_type, created_by)
  VALUES (movement, company, 'receipt', owner_membership);
  INSERT INTO stock_movement_lines(id, company_id, movement_id, material_id, location_id, purchase_item_id, direction, quantity, cost_total_czk)
  VALUES ('00000000-0000-0000-0000-000000000930', company, movement, material2, location, '00000000-0000-0000-0000-000000000928', 'in', 5, 150);

  movement := '00000000-0000-0000-0000-000000000931';
  INSERT INTO stock_movements(id, company_id, movement_type, created_by)
  VALUES (movement, company, 'consumption', owner_membership);
  INSERT INTO stock_movement_lines(id, company_id, movement_id, material_id, location_id, job_id, direction, quantity)
  VALUES ('00000000-0000-0000-0000-000000000932', company, movement, material2, location, job, 'out', 2);
  SELECT cost_total_czk INTO cost FROM stock_movement_lines
  WHERE company_id = company AND id = '00000000-0000-0000-0000-000000000932';
  IF cost <> 52.50 THEN RAISE EXCEPTION 'Expected weighted-average consumption 52.50 CZK, got %', cost; END IF;

  SELECT quantity_on_hand, value_on_hand_czk INTO balance, cost
  FROM stock_valuation_balances
  WHERE company_id = company AND material_id = material2 AND location_id = location;
  IF balance <> 6 OR cost <> 157.50 THEN
    RAISE EXCEPTION 'Expected remaining stock 6 pcs / 157.50 CZK, got % / %', balance, cost;
  END IF;

  -- Linked partial returns restore the exact original issue cost, including rounding residue.
  movement := '00000000-0000-0000-0000-000000000933';
  INSERT INTO stock_movements(id, company_id, movement_type, created_by)
  VALUES (movement, company, 'return', owner_membership);
  INSERT INTO stock_movement_lines(id, company_id, movement_id, material_id, location_id, job_id, direction, quantity, reverses_line_id)
  VALUES ('00000000-0000-0000-0000-000000000934', company, movement, material2, location, job, 'in', 1, '00000000-0000-0000-0000-000000000932');
  SELECT cost_total_czk INTO cost FROM stock_movement_lines
  WHERE company_id = company AND id = '00000000-0000-0000-0000-000000000934';
  IF cost <> 26.25 THEN RAISE EXCEPTION 'Expected first return valuation 26.25 CZK, got %', cost; END IF;

  movement := '00000000-0000-0000-0000-000000000935';
  INSERT INTO stock_movements(id, company_id, movement_type, created_by)
  VALUES (movement, company, 'return', owner_membership);
  INSERT INTO stock_movement_lines(id, company_id, movement_id, material_id, location_id, job_id, direction, quantity, reverses_line_id)
  VALUES ('00000000-0000-0000-0000-000000000936', company, movement, material2, location, job, 'in', 1, '00000000-0000-0000-0000-000000000932');
  SELECT cost_total_czk INTO cost FROM stock_movement_lines
  WHERE company_id = company AND id = '00000000-0000-0000-0000-000000000936';
  IF cost <> 26.25 THEN RAISE EXCEPTION 'Expected final return valuation 26.25 CZK, got %', cost; END IF;

  SELECT quantity_on_hand, value_on_hand_czk INTO balance, cost
  FROM stock_valuation_balances
  WHERE company_id = company AND material_id = material2 AND location_id = location;
  IF balance <> 8 OR cost <> 210 THEN
    RAISE EXCEPTION 'Expected stock after returns 8 pcs / 210 CZK, got % / %', balance, cost;
  END IF;

  -- Inventurní příjem s oceněním navýší sklad i hodnotu; inventurní výdej použije vážený průměr.
  movement := '00000000-0000-0000-0000-000000000937';
  INSERT INTO stock_movements(id, company_id, movement_type, created_by)
  VALUES (movement, company, 'adjustment_in', owner_membership);
  INSERT INTO stock_movement_lines(id, company_id, movement_id, material_id, location_id, direction, quantity, cost_total_czk)
  VALUES ('00000000-0000-0000-0000-000000000938', company, movement, material2, location, 'in', 2, 60);

  movement := '00000000-0000-0000-0000-000000000939';
  INSERT INTO stock_movements(id, company_id, movement_type, created_by)
  VALUES (movement, company, 'adjustment_out', owner_membership);
  INSERT INTO stock_movement_lines(id, company_id, movement_id, material_id, location_id, direction, quantity)
  VALUES ('00000000-0000-0000-0000-000000000940', company, movement, material2, location, 'out', 1);
  SELECT cost_total_czk INTO cost FROM stock_movement_lines
  WHERE company_id = company AND id = '00000000-0000-0000-0000-000000000940';
  IF cost <> 27 THEN RAISE EXCEPTION 'Expected adjustment-out cost 27 CZK, got %', cost; END IF;
  SELECT quantity_on_hand, value_on_hand_czk INTO balance, cost
  FROM stock_valuation_balances
  WHERE company_id = company AND material_id = material2 AND location_id = location;
  IF balance <> 9 OR cost <> 243 THEN
    RAISE EXCEPTION 'Expected adjusted stock 9 pcs / 243 CZK, got % / %', balance, cost;
  END IF;

  -- Inventurní výdej nesmí vytvořit záporný sklad.
  BEGIN
    movement := '00000000-0000-0000-0000-000000000941';
    INSERT INTO stock_movements(id, company_id, movement_type, created_by)
    VALUES (movement, company, 'adjustment_out', owner_membership);
    INSERT INTO stock_movement_lines(id, company_id, movement_id, material_id, location_id, direction, quantity)
    VALUES ('00000000-0000-0000-0000-000000000942', company, movement, material, location, 'out', 5);
    RAISE EXCEPTION 'Negative inventory adjustment unexpectedly succeeded';
  EXCEPTION WHEN SQLSTATE '23514' THEN NULL;
  END;

  BEGIN
    UPDATE stock_movements SET note = 'tampered' WHERE company_id = company AND id = '00000000-0000-0000-0000-000000000939';
    RAISE EXCEPTION 'Stock movement UPDATE unexpectedly succeeded';
  EXCEPTION WHEN SQLSTATE '55000' THEN NULL;
  END;
END
$stock_test$;
SET CONSTRAINTS ALL IMMEDIATE;
ROLLBACK;
