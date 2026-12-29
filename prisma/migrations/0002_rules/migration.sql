-- Doplňující pravidla, která Prisma schema neumí. Spustit po základní migraci.
ALTER TABLE work_logs ADD CONSTRAINT work_logs_time_chk CHECK (ended_at > started_at AND break_minutes >= 0 AND break_minutes * interval '1 minute' < ended_at - started_at);
ALTER TABLE purchase_documents ADD CONSTRAINT purchase_total_chk CHECK (total >= 0);
ALTER TABLE file_attachments ADD CONSTRAINT attachment_one_target CHECK (num_nonnulls(diary_entry_id, purchase_document_id) = 1);
ALTER TABLE billing_export_items ADD CONSTRAINT billing_one_source CHECK (num_nonnulls(work_log_id, allocation_id) = 1);
ALTER TABLE files ADD CONSTRAINT taken_at_chk CHECK ((taken_at IS NULL) = (taken_at_source = 'unknown'));

CREATE UNIQUE INDEX job_assignment_active_uq ON job_assignments (company_id, job_id, membership_id) WHERE valid_to IS NULL;
CREATE UNIQUE INDEX billing_work_log_uq ON billing_export_items (company_id, work_log_id) WHERE voided_at IS NULL;
CREATE UNIQUE INDEX billing_allocation_uq ON billing_export_items (company_id, allocation_id) WHERE voided_at IS NULL;

-- Aplikace se připojuje rolí bez vlastnictví tabulek a bez BYPASSRLS.
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='remeslo_app') THEN CREATE ROLE remeslo_app NOLOGIN; END IF; END $$;
GRANT USAGE ON SCHEMA public TO remeslo_app;
GRANT SELECT, INSERT, UPDATE ON ALL TABLES IN SCHEMA public TO remeslo_app;
GRANT DELETE ON role_permissions, customer_contacts TO remeslo_app;
REVOKE UPDATE ON diary_entry_revisions, job_status_history, audit_logs FROM remeslo_app;
REVOKE INSERT, UPDATE ON permissions FROM remeslo_app;

CREATE FUNCTION app_company() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('app.company_id', true), '')::uuid $$;
CREATE FUNCTION app_user() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('app.user_id', true), '')::uuid $$;

DO $$ DECLARE t text; BEGIN
  FOR t IN SELECT table_name FROM information_schema.columns WHERE table_schema='public' AND column_name='company_id' LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant ON %I USING (company_id = app_company()) WITH CHECK (company_id = app_company())', t);
  END LOOP;
END $$;
-- po přihlášení, před výběrem firmy: uživatel vidí svá členství a své firmy
CREATE POLICY own_memberships ON memberships FOR SELECT USING (user_id = app_user());
ALTER TABLE companies ENABLE ROW LEVEL SECURITY;
ALTER TABLE companies FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON companies USING (id = app_company()) WITH CHECK (id = app_company());
CREATE POLICY own_companies ON companies FOR SELECT USING (EXISTS (SELECT 1 FROM memberships m WHERE m.company_id = companies.id AND m.user_id = app_user() AND m.status = 'active'));
-- Pozn.: tabulka users je globální a RLS nemá; přístup k ní musí hlídat serverová vrstva.
DO $$ BEGIN IF to_regclass('public._prisma_migrations') IS NOT NULL THEN REVOKE ALL ON _prisma_migrations FROM remeslo_app; END IF; END $$;
