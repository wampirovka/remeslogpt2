-- Základ zákaznické identity a jednorázových přístupových tokenů.
CREATE TYPE "CustomerPortalIdentityStatus" AS ENUM ('invited', 'active', 'disabled');

CREATE TABLE customer_portal_identities (
  id uuid PRIMARY KEY,
  company_id uuid NOT NULL,
  customer_id uuid NOT NULL,
  user_id uuid NOT NULL,
  status "CustomerPortalIdentityStatus" NOT NULL DEFAULT 'invited',
  created_at timestamptz(3) NOT NULL DEFAULT now(),
  updated_at timestamptz(3) NOT NULL DEFAULT now(),
  CONSTRAINT customer_portal_identities_company_id_uq UNIQUE (company_id, id),
  CONSTRAINT customer_portal_identities_customer_user_uq UNIQUE (company_id, customer_id, user_id),
  CONSTRAINT customer_portal_identities_customer_fk
    FOREIGN KEY (company_id, customer_id) REFERENCES customers(company_id, id) ON DELETE RESTRICT,
  CONSTRAINT customer_portal_identities_user_fk
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE INDEX customer_portal_identities_user_status_idx
  ON customer_portal_identities(user_id, status);
CREATE INDEX customer_portal_identities_customer_status_idx
  ON customer_portal_identities(company_id, customer_id, status);

ALTER TABLE jobs
  ADD CONSTRAINT jobs_company_customer_id_uq UNIQUE (company_id, customer_id, id);

CREATE TABLE customer_portal_access_tokens (
  id uuid PRIMARY KEY,
  company_id uuid NOT NULL,
  customer_id uuid NOT NULL,
  job_id uuid,
  token_hash char(64) NOT NULL UNIQUE,
  requested_email varchar(320) NOT NULL,
  expires_at timestamptz(3) NOT NULL,
  used_at timestamptz(3),
  revoked_at timestamptz(3),
  created_at timestamptz(3) NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  CONSTRAINT customer_portal_access_tokens_company_id_uq UNIQUE (company_id, id),
  CONSTRAINT customer_portal_access_tokens_hash_chk CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  CONSTRAINT customer_portal_access_tokens_email_chk CHECK (length(trim(requested_email)) BETWEEN 3 AND 320),
  CONSTRAINT customer_portal_access_tokens_expiry_chk CHECK (expires_at > created_at),
  CONSTRAINT customer_portal_access_tokens_single_terminal_state_chk CHECK (used_at IS NULL OR revoked_at IS NULL),
  CONSTRAINT customer_portal_access_tokens_customer_fk
    FOREIGN KEY (company_id, customer_id) REFERENCES customers(company_id, id) ON DELETE RESTRICT,
  CONSTRAINT customer_portal_access_tokens_job_fk
    FOREIGN KEY (company_id, customer_id, job_id) REFERENCES jobs(company_id, customer_id, id) ON DELETE RESTRICT,
  CONSTRAINT customer_portal_access_tokens_creator_fk
    FOREIGN KEY (company_id, created_by) REFERENCES memberships(company_id, id) ON DELETE RESTRICT
);

CREATE INDEX customer_portal_access_tokens_customer_created_idx
  ON customer_portal_access_tokens(company_id, customer_id, created_at DESC);
CREATE INDEX customer_portal_access_tokens_expiry_idx
  ON customer_portal_access_tokens(expires_at)
  WHERE used_at IS NULL AND revoked_at IS NULL;

-- Stejně jako ostatní tenant tabulky jsou nové tabulky pod FORCE RLS.
ALTER TABLE customer_portal_identities ENABLE ROW LEVEL SECURITY;
ALTER TABLE customer_portal_identities FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON customer_portal_identities
  USING (company_id = app_company() OR (user_id = app_user() AND status = 'active'))
  WITH CHECK (company_id = app_company());

ALTER TABLE customer_portal_access_tokens ENABLE ROW LEVEL SECURITY;
ALTER TABLE customer_portal_access_tokens FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON customer_portal_access_tokens
  USING (company_id = app_company())
  WITH CHECK (company_id = app_company());

-- Zatím pouze čtení. Zápis identity a tokenů bude zpřístupněn až přes
-- auditované serverové operace / atomickou DB funkci, nikoli obecné CRUD.
REVOKE ALL ON customer_portal_identities, customer_portal_access_tokens FROM remeslo_app;
GRANT SELECT ON customer_portal_identities, customer_portal_access_tokens TO remeslo_app;
