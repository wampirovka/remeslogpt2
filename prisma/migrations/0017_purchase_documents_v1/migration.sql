-- Evidence přijatých nákupních dokladů a bezpečné rozdělení položek na zakázky.
ALTER TABLE purchase_documents
  ADD COLUMN supplier_document_number varchar(100),
  ADD COLUMN currency char(3) NOT NULL DEFAULT 'CZK',
  ADD COLUMN note varchar(2000);

ALTER TABLE purchase_documents
  ADD CONSTRAINT purchase_currency_chk CHECK (currency ~ '^[A-Z]{3}$');

ALTER TABLE purchase_items
  ADD CONSTRAINT purchase_item_quantity_chk CHECK (quantity > 0),
  ADD CONSTRAINT purchase_item_total_chk CHECK (total >= 0),
  ADD CONSTRAINT purchase_item_unit_price_chk CHECK (unit_price IS NULL OR unit_price >= 0),
  ADD CONSTRAINT purchase_item_vat_rate_chk CHECK (vat_rate IS NULL OR (vat_rate >= 0 AND vat_rate <= 100));

ALTER TABLE purchase_item_allocations
  ADD CONSTRAINT purchase_allocation_values_chk CHECK (quantity > 0 AND amount >= 0);

-- Souběžné přiřazení stejné položky serializuje zámek nad řádkem purchase_items.
-- Tím databáze chrání součet přiřazeného množství i částky před překročením dokladu.
CREATE OR REPLACE FUNCTION enforce_purchase_item_allocation_capacity()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  item_quantity numeric;
  item_total numeric;
  allocated_quantity numeric;
  allocated_amount numeric;
BEGIN
  PERFORM 1
  FROM purchase_items
  WHERE company_id = NEW.company_id AND id = NEW.item_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Purchase item not found' USING ERRCODE = '23503';
  END IF;

  SELECT quantity, total
    INTO item_quantity, item_total
  FROM purchase_items
  WHERE company_id = NEW.company_id AND id = NEW.item_id;

  SELECT COALESCE(SUM(quantity), 0), COALESCE(SUM(amount), 0)
    INTO allocated_quantity, allocated_amount
  FROM purchase_item_allocations
  WHERE company_id = NEW.company_id AND item_id = NEW.item_id;

  IF allocated_quantity + NEW.quantity > item_quantity THEN
    RAISE EXCEPTION 'Allocated quantity exceeds purchased quantity' USING ERRCODE = '23514';
  END IF;
  IF allocated_amount + NEW.amount > item_total THEN
    RAISE EXCEPTION 'Allocated amount exceeds purchase line total' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER purchase_item_allocation_capacity_trg
BEFORE INSERT ON purchase_item_allocations
FOR EACH ROW EXECUTE FUNCTION enforce_purchase_item_allocation_capacity();

REVOKE UPDATE, DELETE ON purchase_item_allocations FROM remeslo_app;

INSERT INTO permissions(code, description) VALUES
  ('purchases.view', 'Zobrazovat nákupní doklady a přiřazení materiálu'),
  ('purchases.create', 'Evidovat přijaté nákupní doklady'),
  ('purchases.allocate', 'Přiřazovat položky nákupních dokladů na zakázky')
ON CONFLICT (code) DO NOTHING;

INSERT INTO role_permissions(company_id, role_id, permission_code)
SELECT r.company_id, r.id, permission_code
FROM roles r
CROSS JOIN (VALUES ('purchases.view'), ('purchases.create'), ('purchases.allocate'), ('jobs.view_all')) p(permission_code)
WHERE r.system_key = 'MANAGER'
ON CONFLICT DO NOTHING;

CREATE INDEX purchase_documents_company_issued_idx
  ON purchase_documents (company_id, issued_on DESC, created_at DESC);
CREATE INDEX purchase_allocations_company_job_idx
  ON purchase_item_allocations (company_id, job_id, item_id);
