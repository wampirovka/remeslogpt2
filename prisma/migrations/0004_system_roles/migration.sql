-- Stabilní identifikátor systémové role. Název role je pouze zobrazovací text.
ALTER TABLE roles ADD COLUMN system_key TEXT;

ALTER TABLE roles
  ADD CONSTRAINT roles_system_key_chk
  CHECK (system_key IS NULL OR system_key IN ('OWNER', 'ADMIN', 'MANAGER', 'EMPLOYEE'));

CREATE UNIQUE INDEX roles_company_id_system_key_key
  ON roles(company_id, system_key);

COMMENT ON COLUMN roles.system_key IS
  'Stabilní interní identifikátor systémové role; NULL označuje vlastní/legacy roli.';
