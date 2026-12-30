-- Zásobní evidence je vedena výhradně jako neměnná kniha skladových pohybů.
CREATE TYPE "StockMovementType" AS ENUM ('receipt', 'consumption', 'return', 'adjustment_in', 'adjustment_out');
CREATE TYPE "StockDirection" AS ENUM ('in', 'out');

CREATE TABLE materials (
  id uuid PRIMARY KEY,
  company_id uuid NOT NULL REFERENCES companies(id) ON DELETE RESTRICT,
  name varchar(200) NOT NULL,
  unit varchar(20),
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz(3) NOT NULL DEFAULT now(),
  updated_at timestamptz(3) NOT NULL DEFAULT now(),
  CONSTRAINT materials_company_id_uq UNIQUE (company_id, id),
  CONSTRAINT materials_name_chk CHECK (length(btrim(name)) > 0),
  CONSTRAINT materials_unit_chk CHECK (unit IS NULL OR length(btrim(unit)) > 0),
  CONSTRAINT materials_company_name_uq UNIQUE (company_id, name)
);
CREATE INDEX materials_company_active_name_idx ON materials(company_id, is_active, name);

CREATE TABLE stock_locations (
  id uuid PRIMARY KEY,
  company_id uuid NOT NULL REFERENCES companies(id) ON DELETE RESTRICT,
  name varchar(120) NOT NULL,
  is_default boolean NOT NULL DEFAULT false,
  created_at timestamptz(3) NOT NULL DEFAULT now(),
  CONSTRAINT stock_locations_company_id_uq UNIQUE (company_id, id),
  CONSTRAINT stock_locations_company_name_uq UNIQUE (company_id, name),
  CONSTRAINT stock_locations_name_chk CHECK (length(btrim(name)) > 0)
);
CREATE UNIQUE INDEX stock_locations_one_default_uq ON stock_locations(company_id) WHERE is_default;
CREATE INDEX stock_locations_company_default_idx ON stock_locations(company_id, is_default);

ALTER TABLE purchase_items ADD COLUMN material_id uuid;
ALTER TABLE purchase_items ADD CONSTRAINT purchase_item_material_fk
  FOREIGN KEY (company_id, material_id) REFERENCES materials(company_id, id) ON DELETE RESTRICT;
CREATE INDEX purchase_items_company_material_idx ON purchase_items(company_id, material_id);

CREATE TABLE stock_movements (
  id uuid PRIMARY KEY,
  company_id uuid NOT NULL REFERENCES companies(id) ON DELETE RESTRICT,
  movement_type "StockMovementType" NOT NULL,
  note varchar(1000),
  created_by uuid NOT NULL,
  created_at timestamptz(3) NOT NULL DEFAULT now(),
  CONSTRAINT stock_movements_company_id_uq UNIQUE (company_id, id),
  CONSTRAINT stock_movements_author_fk FOREIGN KEY (company_id, created_by)
    REFERENCES memberships(company_id, id) ON DELETE RESTRICT
);
CREATE INDEX stock_movements_company_created_idx ON stock_movements(company_id, created_at DESC);
CREATE INDEX stock_movements_company_type_created_idx ON stock_movements(company_id, movement_type, created_at DESC);

CREATE TABLE stock_movement_lines (
  id uuid PRIMARY KEY,
  company_id uuid NOT NULL,
  movement_id uuid NOT NULL,
  material_id uuid NOT NULL,
  location_id uuid NOT NULL,
  job_id uuid,
  purchase_item_id uuid,
  direction "StockDirection" NOT NULL,
  quantity numeric(14,3) NOT NULL,
  unit_snapshot varchar(20),
  CONSTRAINT stock_movement_lines_company_id_uq UNIQUE (company_id, id),
  CONSTRAINT stock_movement_lines_movement_fk FOREIGN KEY (company_id, movement_id)
    REFERENCES stock_movements(company_id, id) ON DELETE RESTRICT,
  CONSTRAINT stock_movement_lines_material_fk FOREIGN KEY (company_id, material_id)
    REFERENCES materials(company_id, id) ON DELETE RESTRICT,
  CONSTRAINT stock_movement_lines_location_fk FOREIGN KEY (company_id, location_id)
    REFERENCES stock_locations(company_id, id) ON DELETE RESTRICT,
  CONSTRAINT stock_movement_lines_job_fk FOREIGN KEY (company_id, job_id)
    REFERENCES jobs(company_id, id) ON DELETE RESTRICT,
  CONSTRAINT stock_movement_lines_purchase_item_fk FOREIGN KEY (company_id, purchase_item_id)
    REFERENCES purchase_items(company_id, id) ON DELETE RESTRICT,
  CONSTRAINT stock_movement_lines_quantity_chk CHECK (quantity > 0),
  CONSTRAINT stock_movement_lines_unit_chk CHECK (unit_snapshot IS NULL OR length(btrim(unit_snapshot)) > 0)
);
CREATE INDEX stock_lines_company_material_location_idx ON stock_movement_lines(company_id, material_id, location_id);
CREATE INDEX stock_lines_company_job_idx ON stock_movement_lines(company_id, job_id);
CREATE INDEX stock_lines_company_purchase_item_idx ON stock_movement_lines(company_id, purchase_item_id);

ALTER TABLE materials ENABLE ROW LEVEL SECURITY;
ALTER TABLE materials FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON materials USING (company_id = app_company()) WITH CHECK (company_id = app_company());
ALTER TABLE stock_locations ENABLE ROW LEVEL SECURITY;
ALTER TABLE stock_locations FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON stock_locations USING (company_id = app_company()) WITH CHECK (company_id = app_company());
ALTER TABLE stock_movements ENABLE ROW LEVEL SECURITY;
ALTER TABLE stock_movements FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON stock_movements USING (company_id = app_company()) WITH CHECK (company_id = app_company());
ALTER TABLE stock_movement_lines ENABLE ROW LEVEL SECURITY;
ALTER TABLE stock_movement_lines FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON stock_movement_lines USING (company_id = app_company()) WITH CHECK (company_id = app_company());

GRANT SELECT, INSERT, UPDATE ON materials TO remeslo_app;
GRANT SELECT, INSERT ON stock_locations TO remeslo_app;
GRANT SELECT, INSERT ON stock_movements, stock_movement_lines TO remeslo_app;
REVOKE UPDATE, DELETE, TRUNCATE ON stock_movements, stock_movement_lines FROM remeslo_app;

CREATE FUNCTION guard_stock_movement_line()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  movement_kind "StockMovementType";
  item_quantity numeric;
  item_material uuid;
  item_status "PurchaseStatus";
  received_quantity numeric;
  available_quantity numeric;
  job_consumed numeric;
BEGIN
  SELECT movement_type INTO movement_kind
  FROM stock_movements
  WHERE company_id = NEW.company_id AND id = NEW.movement_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Stock movement not found' USING ERRCODE = '23503';
  END IF;

  -- Serializace všech pohybů stejného materiálu brání souběžnému výdeji do záporného stavu.
  PERFORM 1 FROM materials
  WHERE company_id = NEW.company_id AND id = NEW.material_id AND is_active
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Material not found or inactive' USING ERRCODE = '23503';
  END IF;

  PERFORM 1 FROM stock_locations
  WHERE company_id = NEW.company_id AND id = NEW.location_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Stock location not found' USING ERRCODE = '23503';
  END IF;

  IF movement_kind = 'receipt' THEN
    IF NEW.direction <> 'in' OR NEW.job_id IS NOT NULL OR NEW.purchase_item_id IS NULL THEN
      RAISE EXCEPTION 'Invalid receipt movement line' USING ERRCODE = '23514';
    END IF;
    SELECT pi.quantity, pi.material_id, pd.status
      INTO item_quantity, item_material, item_status
    FROM purchase_items pi
    JOIN purchase_documents pd ON pd.company_id = pi.company_id AND pd.id = pi.document_id
    WHERE pi.company_id = NEW.company_id AND pi.id = NEW.purchase_item_id
    FOR UPDATE OF pi;
    IF NOT FOUND OR item_status <> 'recorded' OR item_material IS DISTINCT FROM NEW.material_id THEN
      RAISE EXCEPTION 'Purchase item is not available for this material receipt' USING ERRCODE = '23514';
    END IF;
    SELECT COALESCE(SUM(sml.quantity), 0) INTO received_quantity
    FROM stock_movement_lines sml
    JOIN stock_movements sm ON sm.company_id = sml.company_id AND sm.id = sml.movement_id
    WHERE sml.company_id = NEW.company_id AND sml.purchase_item_id = NEW.purchase_item_id
      AND sm.movement_type = 'receipt';
    IF received_quantity + NEW.quantity > item_quantity THEN
      RAISE EXCEPTION 'Received quantity exceeds purchase item quantity' USING ERRCODE = '23514';
    END IF;
  ELSIF movement_kind = 'consumption' THEN
    IF NEW.direction <> 'out' OR NEW.job_id IS NULL OR NEW.purchase_item_id IS NOT NULL THEN
      RAISE EXCEPTION 'Invalid consumption movement line' USING ERRCODE = '23514';
    END IF;
    PERFORM 1 FROM jobs WHERE company_id = NEW.company_id AND id = NEW.job_id AND archived_at IS NULL;
    IF NOT FOUND THEN RAISE EXCEPTION 'Job is not active' USING ERRCODE = '23514'; END IF;
    SELECT COALESCE(SUM(CASE WHEN direction = 'in' THEN quantity ELSE -quantity END), 0)
      INTO available_quantity
    FROM stock_movement_lines
    WHERE company_id = NEW.company_id AND material_id = NEW.material_id AND location_id = NEW.location_id;
    IF available_quantity < NEW.quantity THEN
      RAISE EXCEPTION 'Insufficient stock quantity' USING ERRCODE = '23514';
    END IF;
  ELSIF movement_kind = 'return' THEN
    IF NEW.direction <> 'in' OR NEW.job_id IS NULL OR NEW.purchase_item_id IS NOT NULL THEN
      RAISE EXCEPTION 'Invalid return movement line' USING ERRCODE = '23514';
    END IF;
    SELECT COALESCE(SUM(CASE
      WHEN sm.movement_type = 'consumption' AND sml.direction = 'out' THEN sml.quantity
      WHEN sm.movement_type = 'return' AND sml.direction = 'in' THEN -sml.quantity
      ELSE 0 END), 0)
      INTO job_consumed
    FROM stock_movement_lines sml
    JOIN stock_movements sm ON sm.company_id = sml.company_id AND sm.id = sml.movement_id
    WHERE sml.company_id = NEW.company_id AND sml.material_id = NEW.material_id AND sml.job_id = NEW.job_id;
    IF job_consumed < NEW.quantity THEN
      RAISE EXCEPTION 'Return quantity exceeds net job consumption' USING ERRCODE = '23514';
    END IF;
  ELSIF movement_kind = 'adjustment_in' THEN
    IF NEW.direction <> 'in' OR NEW.job_id IS NOT NULL OR NEW.purchase_item_id IS NOT NULL THEN
      RAISE EXCEPTION 'Invalid stock adjustment line' USING ERRCODE = '23514';
    END IF;
  ELSIF movement_kind = 'adjustment_out' THEN
    IF NEW.direction <> 'out' OR NEW.job_id IS NOT NULL OR NEW.purchase_item_id IS NOT NULL THEN
      RAISE EXCEPTION 'Invalid stock adjustment line' USING ERRCODE = '23514';
    END IF;
    SELECT COALESCE(SUM(CASE WHEN direction = 'in' THEN quantity ELSE -quantity END), 0)
      INTO available_quantity
    FROM stock_movement_lines
    WHERE company_id = NEW.company_id AND material_id = NEW.material_id AND location_id = NEW.location_id;
    IF available_quantity < NEW.quantity THEN
      RAISE EXCEPTION 'Insufficient stock quantity for adjustment' USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER stock_movement_line_guard_trg
BEFORE INSERT ON stock_movement_lines
FOR EACH ROW EXECUTE FUNCTION guard_stock_movement_line();

CREATE FUNCTION prevent_stock_ledger_mutation()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Stock ledger is append-only; create a correcting movement instead' USING ERRCODE = '55000';
END;
$$;
CREATE TRIGGER stock_movements_immutable_trg
BEFORE UPDATE OR DELETE ON stock_movements
FOR EACH ROW EXECUTE FUNCTION prevent_stock_ledger_mutation();
CREATE TRIGGER stock_movement_lines_immutable_trg
BEFORE UPDATE OR DELETE ON stock_movement_lines
FOR EACH ROW EXECUTE FUNCTION prevent_stock_ledger_mutation();

INSERT INTO permissions(code, description) VALUES
  ('stock.view', 'Zobrazovat sklad a dostupné množství materiálu'),
  ('stock.manage', 'Spravovat katalog skladového materiálu'),
  ('stock.receive', 'Přijímat nakoupený materiál na sklad'),
  ('stock.consume', 'Vydávat materiál do spotřeby na zakázce'),
  ('stock.return', 'Vracet nespotřebovaný materiál ze zakázky'),
  ('stock.adjust', 'Provádět inventurní a opravné skladové pohyby')
ON CONFLICT (code) DO NOTHING;

INSERT INTO role_permissions(company_id, role_id, permission_code)
SELECT r.company_id, r.id, p.permission_code
FROM roles r
CROSS JOIN (VALUES
  ('stock.view'), ('stock.manage'), ('stock.receive'), ('stock.consume'), ('stock.return'), ('stock.adjust')
) p(permission_code)
WHERE r.system_key = 'MANAGER'
ON CONFLICT DO NOTHING;

INSERT INTO role_permissions(company_id, role_id, permission_code)
SELECT r.company_id, r.id, p.permission_code
FROM roles r
CROSS JOIN (VALUES ('stock.view'), ('stock.consume'), ('stock.return')) p(permission_code)
WHERE r.system_key = 'EMPLOYEE'
ON CONFLICT DO NOTHING;

CREATE FUNCTION ensure_stock_movement_has_lines()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM stock_movement_lines
    WHERE company_id = NEW.company_id AND movement_id = NEW.id
  ) THEN
    RAISE EXCEPTION 'Stock movement must contain at least one line' USING ERRCODE = '23514';
  END IF;
  RETURN NULL;
END;
$$;
CREATE CONSTRAINT TRIGGER stock_movement_requires_line_trg
AFTER INSERT ON stock_movements
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION ensure_stock_movement_has_lines();
