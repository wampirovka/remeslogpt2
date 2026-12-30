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
  movement uuid;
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
    INSERT INTO stock_movement_lines(id, company_id, movement_id, material_id, location_id, job_id, direction, quantity)
    VALUES ('00000000-0000-0000-0000-000000000914', company, movement, material, location, job, 'in', 3);
    RAISE EXCEPTION 'Excessive return unexpectedly succeeded';
  EXCEPTION WHEN SQLSTATE '23514' THEN NULL;
  END;

  movement := '00000000-0000-0000-0000-000000000915';
  INSERT INTO stock_movements(id, company_id, movement_type, created_by)
  VALUES (movement, company, 'return', owner_membership);
  INSERT INTO stock_movement_lines(id, company_id, movement_id, material_id, location_id, job_id, direction, quantity)
  VALUES ('00000000-0000-0000-0000-000000000916', company, movement, material, location, job, 'in', 1);

  SELECT SUM(CASE WHEN direction = 'in' THEN quantity ELSE -quantity END)
  INTO balance FROM stock_movement_lines
  WHERE company_id = company AND material_id = material AND location_id = location;
  IF balance <> 4 THEN RAISE EXCEPTION 'Expected stock balance 4, got %', balance; END IF;

  BEGIN
    UPDATE stock_movements SET note = 'tampered' WHERE company_id = company AND id = movement;
    RAISE EXCEPTION 'Stock movement UPDATE unexpectedly succeeded';
  EXCEPTION WHEN SQLSTATE '55000' THEN NULL;
  END;
END
$stock_test$;
SET CONSTRAINTS ALL IMMEDIATE;
ROLLBACK;
