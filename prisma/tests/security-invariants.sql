-- Bezpečnostní invarianty pro PostgreSQL role a tenant RLS.
-- Spouští se po migracích a vývojovém seedu jako DB owner.
DO $$
DECLARE
  protected_table text;
  rls_enabled boolean;
  rls_forced boolean;
BEGIN
  IF NOT has_table_privilege('remeslo_web', 'permissions', 'SELECT')
     OR has_table_privilege('remeslo_web', 'permissions', 'INSERT')
     OR has_table_privilege('remeslo_web', 'permissions', 'UPDATE') THEN
    RAISE EXCEPTION 'remeslo_web must read, but not mutate, permissions';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM permissions WHERE code = 'customers.view')
     OR NOT EXISTS (SELECT 1 FROM permissions WHERE code = 'customers.create')
     OR NOT EXISTS (SELECT 1 FROM permissions WHERE code = 'jobs.create')
     OR NOT EXISTS (SELECT 1 FROM permissions WHERE code = 'stock.consume')
     OR NOT EXISTS (SELECT 1 FROM permissions WHERE code = 'stock.receive')
     OR NOT EXISTS (SELECT 1 FROM permissions WHERE code = 'jobs.cost_plan.view')
     OR NOT EXISTS (SELECT 1 FROM permissions WHERE code = 'jobs.cost_plan.manage')
     OR NOT EXISTS (SELECT 1 FROM permissions WHERE code = 'offers.view')
     OR NOT EXISTS (SELECT 1 FROM permissions WHERE code = 'offers.create')
     OR NOT EXISTS (SELECT 1 FROM permissions WHERE code = 'offers.manage')
     OR NOT EXISTS (SELECT 1 FROM permissions WHERE code = 'offers.publish')
     OR NOT EXISTS (SELECT 1 FROM permissions WHERE code = 'customers.portal.manage')
     OR NOT EXISTS (SELECT 1 FROM permissions WHERE code = 'finance.view')
     OR NOT EXISTS (SELECT 1 FROM permissions WHERE code = 'finance.accounts.manage')
     OR NOT EXISTS (SELECT 1 FROM permissions WHERE code = 'finance.categories.manage')
     OR NOT EXISTS (SELECT 1 FROM permissions WHERE code = 'finance.movements.create')
     OR NOT EXISTS (SELECT 1 FROM permissions WHERE code = 'finance.documents.view')
     OR NOT EXISTS (SELECT 1 FROM permissions WHERE code = 'finance.documents.manage')
     OR NOT EXISTS (SELECT 1 FROM permissions WHERE code = 'finance.documents.issue')
     OR NOT EXISTS (SELECT 1 FROM permissions WHERE code = 'finance.purchase_payments.view')
     OR NOT EXISTS (SELECT 1 FROM permissions WHERE code = 'finance.purchase_payments.manage')
     OR NOT EXISTS (SELECT 1 FROM permissions WHERE code = 'finance.movements.reverse')
      OR NOT EXISTS (SELECT 1 FROM permissions WHERE code = 'finance.vouchers.view')
      OR NOT EXISTS (SELECT 1 FROM permissions WHERE code = 'finance.vouchers.manage')
     OR NOT EXISTS (SELECT 1 FROM permissions WHERE code = 'finance.payments.allocate')
     OR NOT EXISTS (SELECT 1 FROM permissions WHERE code = 'finance.tax_export') THEN
    RAISE EXCEPTION 'Required customer/job permission codes are missing';
  END IF;

  IF NOT has_table_privilege('remeslo_web', 'memberships', 'SELECT') THEN
    RAISE EXCEPTION 'remeslo_web must be able to read memberships';
  END IF;
  IF has_table_privilege('remeslo_web', 'memberships', 'INSERT')
     OR has_table_privilege('remeslo_web', 'memberships', 'UPDATE')
     OR has_table_privilege('remeslo_web', 'memberships', 'DELETE') THEN
    RAISE EXCEPTION 'remeslo_web must not mutate memberships';
  END IF;

  IF has_table_privilege('remeslo_web', 'role_permissions', 'INSERT')
     OR has_table_privilege('remeslo_web', 'role_permissions', 'UPDATE')
     OR has_table_privilege('remeslo_web', 'role_permissions', 'DELETE') THEN
    RAISE EXCEPTION 'remeslo_web must not mutate role_permissions';
  END IF;

  IF has_column_privilege('remeslo_web', 'roles', 'system_key', 'INSERT')
     OR has_column_privilege('remeslo_web', 'roles', 'system_key', 'UPDATE') THEN
    RAISE EXCEPTION 'remeslo_web must not write roles.system_key';
  END IF;
  IF NOT has_column_privilege('remeslo_web', 'roles', 'name', 'INSERT')
     OR NOT has_column_privilege('remeslo_web', 'roles', 'name', 'UPDATE') THEN
    RAISE EXCEPTION 'remeslo_web should be able to manage role display names';
  END IF;

  IF has_table_privilege('remeslo_web', 'customer_contacts', 'DELETE') THEN
    RAISE EXCEPTION 'remeslo_web must not physically delete customer contacts';
  END IF;

  IF EXISTS (
    SELECT 1 FROM pg_policies
     WHERE schemaname = 'public'
       AND tablename = 'customer_portal_identities'
       AND policyname = 'tenant'
       AND coalesce(qual, '') ILIKE '%app_user%'
  ) THEN
    RAISE EXCEPTION 'Portal identity RLS must not grant cross-company access by app.user_id alone';
  END IF;

  IF NOT has_table_privilege('remeslo_web', 'customer_portal_identities', 'SELECT')
     OR has_table_privilege('remeslo_web', 'customer_portal_identities', 'INSERT')
     OR has_table_privilege('remeslo_web', 'customer_portal_identities', 'UPDATE')
     OR has_table_privilege('remeslo_web', 'customer_portal_identities', 'DELETE') THEN
    RAISE EXCEPTION 'Portal identities must remain read-only through direct table access';
  END IF;
  IF NOT has_table_privilege('remeslo_web', 'customer_portal_access_tokens', 'SELECT')
     OR has_table_privilege('remeslo_web', 'customer_portal_access_tokens', 'INSERT')
     OR has_table_privilege('remeslo_web', 'customer_portal_access_tokens', 'UPDATE')
     OR has_table_privilege('remeslo_web', 'customer_portal_access_tokens', 'DELETE') THEN
    RAISE EXCEPTION 'Portal access tokens must remain read-only through direct table access';
  END IF;

  IF has_table_privilege('remeslo_web', 'audit_logs', 'UPDATE')
     OR has_table_privilege('remeslo_web', 'audit_logs', 'DELETE')
     OR has_table_privilege('remeslo_web', 'audit_logs', 'TRUNCATE') THEN
    RAISE EXCEPTION 'remeslo_web must not mutate audit_logs';
  END IF;
  IF NOT has_table_privilege('remeslo_web', 'audit_logs', 'INSERT') THEN
    RAISE EXCEPTION 'remeslo_web must be able to append audit_logs';
  END IF;

  FOREACH protected_table IN ARRAY ARRAY['companies','memberships','roles','role_permissions','customers','customer_contacts','customer_addresses','jobs','audit_logs','customer_portal_identities','customer_portal_access_tokens','materials','stock_locations','stock_movements','stock_movement_lines','stock_valuation_balances','labor_cost_rates','job_cost_plans','job_cost_plan_versions','job_cost_plan_items','job_direct_costs','offers','offer_versions','offer_items','offer_decisions','portal_job_messages','finance_accounts','finance_categories','financial_movements','cash_voucher_sequences','cash_vouchers','cash_voucher_change_log','billing_documents','billing_document_items','payment_allocations','advance_applications','billing_document_change_log','payment_allocation_change_log','purchase_payment_allocations','purchase_payment_allocation_changes']
  LOOP
    SELECT c.relrowsecurity, c.relforcerowsecurity
      INTO rls_enabled, rls_forced
      FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = 'public' AND c.relname = protected_table;
    IF rls_enabled IS DISTINCT FROM TRUE OR rls_forced IS DISTINCT FROM TRUE THEN
      RAISE EXCEPTION 'RLS must be enabled and forced on %', protected_table;
    END IF;
  END LOOP;

  IF NOT has_table_privilege('remeslo_web', 'stock_valuation_balances', 'SELECT')
     OR has_table_privilege('remeslo_web', 'stock_valuation_balances', 'INSERT')
     OR has_table_privilege('remeslo_web', 'stock_valuation_balances', 'UPDATE')
     OR has_table_privilege('remeslo_web', 'stock_valuation_balances', 'DELETE') THEN
    RAISE EXCEPTION 'Stock valuation balances must be read-only for the web role';
  END IF;

  IF NOT has_table_privilege('remeslo_web', 'job_direct_costs', 'SELECT')
     OR NOT has_table_privilege('remeslo_web', 'job_direct_costs', 'INSERT')
     OR NOT has_table_privilege('remeslo_web', 'job_direct_costs', 'UPDATE')
     OR has_table_privilege('remeslo_web', 'job_direct_costs', 'DELETE') THEN
    RAISE EXCEPTION 'Direct job costs must be readable/appendable/voidable but not deletable';
  END IF;

  IF NOT has_table_privilege('remeslo_web', 'labor_cost_rates', 'SELECT')
     OR NOT has_table_privilege('remeslo_web', 'labor_cost_rates', 'INSERT')
     OR has_table_privilege('remeslo_web', 'labor_cost_rates', 'UPDATE')
     OR has_table_privilege('remeslo_web', 'labor_cost_rates', 'DELETE') THEN
    RAISE EXCEPTION 'Labor cost rates must be readable/appendable but not mutable for the web role';
  END IF;

  IF NOT has_table_privilege('remeslo_web', 'stock_movements', 'SELECT')
     OR NOT has_table_privilege('remeslo_web', 'stock_movements', 'INSERT')
     OR has_table_privilege('remeslo_web', 'stock_movements', 'UPDATE')
     OR has_table_privilege('remeslo_web', 'stock_movements', 'DELETE')
     OR has_table_privilege('remeslo_web', 'stock_movement_lines', 'UPDATE')
     OR has_table_privilege('remeslo_web', 'stock_movement_lines', 'DELETE') THEN
    RAISE EXCEPTION 'Stock ledger must be append-only for the web role';
  END IF;

  IF NOT has_table_privilege('remeslo_web', 'offers', 'SELECT')
     OR NOT has_table_privilege('remeslo_web', 'offers', 'INSERT')
     OR NOT has_table_privilege('remeslo_web', 'offers', 'UPDATE')
     OR has_table_privilege('remeslo_web', 'offers', 'DELETE') THEN
    RAISE EXCEPTION 'Offers must be readable/creatable/updatable but not deletable';
  END IF;
  IF NOT has_table_privilege('remeslo_web', 'offer_versions', 'SELECT')
     OR NOT has_table_privilege('remeslo_web', 'offer_versions', 'INSERT')
     OR NOT has_table_privilege('remeslo_web', 'offer_versions', 'UPDATE')
     OR has_table_privilege('remeslo_web', 'offer_versions', 'DELETE') THEN
    RAISE EXCEPTION 'Offer versions must be appendable and publishable but not deletable';
  END IF;
  IF NOT has_table_privilege('remeslo_web', 'offer_items', 'SELECT')
     OR NOT has_table_privilege('remeslo_web', 'offer_items', 'INSERT')
     OR NOT has_table_privilege('remeslo_web', 'offer_items', 'UPDATE')
     OR NOT has_table_privilege('remeslo_web', 'offer_items', 'DELETE') THEN
    RAISE EXCEPTION 'Draft offer items must be manageable';
  END IF;
  IF NOT has_table_privilege('remeslo_web', 'offer_decisions', 'SELECT')
     OR has_table_privilege('remeslo_web', 'offer_decisions', 'INSERT')
     OR has_table_privilege('remeslo_web', 'offer_decisions', 'UPDATE')
     OR has_table_privilege('remeslo_web', 'offer_decisions', 'DELETE') THEN
    RAISE EXCEPTION 'Offer decisions must remain read-only through direct table access';
  END IF;
  IF NOT has_table_privilege('remeslo_web', 'cash_vouchers', 'SELECT')
     OR NOT has_table_privilege('remeslo_web', 'cash_vouchers', 'UPDATE')
     OR has_table_privilege('remeslo_web', 'cash_vouchers', 'INSERT')
     OR has_table_privilege('remeslo_web', 'cash_vouchers', 'DELETE')
     OR NOT has_table_privilege('remeslo_web', 'cash_voucher_change_log', 'SELECT')
     OR has_table_privilege('remeslo_web', 'cash_voucher_change_log', 'INSERT')
     OR has_table_privilege('remeslo_web', 'cash_voucher_sequences', 'SELECT')
     OR has_table_privilege('remeslo_web', 'cash_voucher_sequences', 'UPDATE') THEN
    RAISE EXCEPTION 'Cash vouchers must be trigger-created, reason-correctable and not directly insertable/deletable';
  END IF;

  IF NOT has_table_privilege('remeslo_web', 'portal_job_messages', 'SELECT')
     OR NOT has_table_privilege('remeslo_web', 'portal_job_messages', 'INSERT')
     OR has_table_privilege('remeslo_web', 'portal_job_messages', 'UPDATE')
     OR has_table_privilege('remeslo_web', 'portal_job_messages', 'DELETE') THEN
    RAISE EXCEPTION 'Portal messages must be readable/appendable but not mutable or deletable';
  END IF;

  IF NOT has_function_privilege('remeslo_app', 'portal_offer_payload(uuid)', 'EXECUTE')
     OR NOT has_function_privilege('remeslo_app', 'portal_decide_offer(uuid,uuid,"OfferDecisionType",character varying)', 'EXECUTE')
     OR has_function_privilege('remeslo_app', 'portal_decide_offer(uuid,"OfferDecisionType",character varying)', 'EXECUTE') THEN
    RAISE EXCEPTION 'Portal role must use scoped offer functions and must not execute the unbound decision overload';
  END IF;

  IF NOT EXISTS (
       SELECT 1 FROM pg_proc p
       WHERE p.pronamespace='public'::regnamespace
         AND p.proname='portal_create_access_token'
         AND has_function_privilege('remeslo_app',p.oid,'EXECUTE')
     )
     OR NOT EXISTS (
       SELECT 1 FROM pg_proc p
       WHERE p.pronamespace='public'::regnamespace
         AND p.proname='portal_redeem_access_token'
         AND has_function_privilege('remeslo_app',p.oid,'EXECUTE')
     )
     OR NOT EXISTS (
       SELECT 1 FROM pg_proc p
       WHERE p.pronamespace='public'::regnamespace
         AND p.proname='portal_customer_overview'
         AND has_function_privilege('remeslo_app',p.oid,'EXECUTE')
     )
     OR NOT EXISTS (
       SELECT 1 FROM pg_proc p
       WHERE p.pronamespace='public'::regnamespace
         AND p.proname='portal_revoke_access_token'
         AND has_function_privilege('remeslo_app',p.oid,'EXECUTE')
     )
     OR NOT EXISTS (
       SELECT 1 FROM pg_proc p
       WHERE p.pronamespace='public'::regnamespace
         AND p.proname='portal_set_identity_status'
         AND has_function_privilege('remeslo_app',p.oid,'EXECUTE')
     )
     OR NOT EXISTS (
       SELECT 1 FROM pg_proc p
       WHERE p.pronamespace='public'::regnamespace
         AND p.proname='portal_customer_job_diary'
         AND has_function_privilege('remeslo_app',p.oid,'EXECUTE')
     )
     OR NOT EXISTS (
       SELECT 1 FROM pg_proc p
       WHERE p.pronamespace='public'::regnamespace
         AND p.proname='portal_customer_attachment_payload'
         AND has_function_privilege('remeslo_app',p.oid,'EXECUTE')
     )
     OR NOT EXISTS (
       SELECT 1 FROM pg_proc p
       WHERE p.pronamespace='public'::regnamespace
         AND p.proname='portal_customer_job_messages'
         AND has_function_privilege('remeslo_app',p.oid,'EXECUTE')
     )
     OR NOT EXISTS (
       SELECT 1 FROM pg_proc p
       WHERE p.pronamespace='public'::regnamespace
         AND p.proname='portal_customer_send_job_message'
         AND has_function_privilege('remeslo_app',p.oid,'EXECUTE')
     ) THEN
    RAISE EXCEPTION 'Portal invitation and overview entry points must be executable by the application role';
  END IF;
END $$;

-- Trigger musí chránit audit i proti omylem udělenému právu DB ownera.
BEGIN;
INSERT INTO audit_logs(id, company_id, user_id, action, entity, entity_id)
VALUES (
  '00000000-0000-0000-0000-000000000999',
  '00000000-0000-0000-0000-000000000001',
  '00000000-0000-0000-0000-000000000020',
  'test.created',
  'test',
  '00000000-0000-0000-0000-000000000003'
);
DO $audit$
BEGIN
  BEGIN
    UPDATE audit_logs SET action = 'test.tampered'
     WHERE id = '00000000-0000-0000-0000-000000000999';
    RAISE EXCEPTION 'Audit UPDATE unexpectedly succeeded';
  EXCEPTION WHEN SQLSTATE '55000' THEN NULL;
  END;
  BEGIN
    DELETE FROM audit_logs WHERE id = '00000000-0000-0000-0000-000000000999';
    RAISE EXCEPTION 'Audit DELETE unexpectedly succeeded';
  EXCEPTION WHEN SQLSTATE '55000' THEN NULL;
  END;
  BEGIN
    EXECUTE 'TRUNCATE TABLE audit_logs';
    RAISE EXCEPTION 'Audit TRUNCATE unexpectedly succeeded';
  EXCEPTION WHEN SQLSTATE '55000' THEN NULL;
  END;
END $audit$;
ROLLBACK;

-- Ověření, že aplikační login vidí pouze tenant z kontextu.
BEGIN;
SET LOCAL ROLE remeslo_web;
SELECT set_config('app.user_id', '00000000-0000-0000-0000-000000000020', true);
SELECT set_config('app.company_id', '00000000-0000-0000-0000-000000000001', true);
DO $$
DECLARE visible_jobs integer;
BEGIN
  SELECT count(*) INTO visible_jobs FROM jobs;
  IF visible_jobs <> 2 THEN
    RAISE EXCEPTION 'Expected 2 jobs in company 1, got %', visible_jobs;
  END IF;
END $$;
SELECT set_config('app.company_id', '00000000-0000-0000-0000-000000000010', true);
DO $$
DECLARE visible_jobs integer;
BEGIN
  SELECT count(*) INTO visible_jobs FROM jobs;
  IF visible_jobs <> 0 THEN
    RAISE EXCEPTION 'Cross-tenant job leak: expected 0 jobs in company 10, got %', visible_jobs;
  END IF;
END $$;
ROLLBACK;

DO $$
BEGIN
  IF NOT has_table_privilege('remeslo_web','financial_movements','SELECT')
     OR NOT has_table_privilege('remeslo_web','financial_movements','INSERT')
     OR has_table_privilege('remeslo_web','financial_movements','UPDATE')
     OR has_table_privilege('remeslo_web','financial_movements','DELETE') THEN
    RAISE EXCEPTION 'Financial movements must be readable/appendable but immutable';
  END IF;
END $$;

DO $billing_security$
BEGIN
 IF NOT has_table_privilege('remeslo_web','billing_documents','SELECT')
    OR NOT has_table_privilege('remeslo_web','billing_documents','INSERT')
    OR NOT has_table_privilege('remeslo_web','billing_documents','UPDATE')
    OR has_table_privilege('remeslo_web','billing_documents','DELETE') THEN
   RAISE EXCEPTION 'Billing documents must be readable, creatable and correctable but not deletable';
 END IF;
 IF NOT has_table_privilege('remeslo_web','billing_document_items','SELECT')
    OR NOT has_table_privilege('remeslo_web','billing_document_items','INSERT')
    OR NOT has_table_privilege('remeslo_web','billing_document_items','UPDATE')
    OR NOT has_table_privilege('remeslo_web','billing_document_items','DELETE') THEN
   RAISE EXCEPTION 'Billing document items must support audited corrections';
 END IF;
 IF NOT has_table_privilege('remeslo_web','payment_allocations','SELECT')
    OR NOT has_table_privilege('remeslo_web','payment_allocations','INSERT')
    OR NOT has_table_privilege('remeslo_web','payment_allocations','UPDATE')
    OR NOT has_table_privilege('remeslo_web','payment_allocations','DELETE') THEN
   RAISE EXCEPTION 'Payment allocations must support audited corrections';
 END IF;
 IF NOT has_table_privilege('remeslo_web','advance_applications','SELECT')
    OR NOT has_table_privilege('remeslo_web','advance_applications','INSERT')
    OR NOT has_table_privilege('remeslo_web','advance_applications','UPDATE')
    OR NOT has_table_privilege('remeslo_web','advance_applications','DELETE') THEN
   RAISE EXCEPTION 'Advance applications must support audited corrections';
 END IF;
 IF NOT has_table_privilege('remeslo_web','billing_document_change_log','SELECT')
    OR NOT has_table_privilege('remeslo_web','billing_document_change_log','INSERT')
    OR has_table_privilege('remeslo_web','billing_document_change_log','UPDATE')
    OR has_table_privilege('remeslo_web','billing_document_change_log','DELETE')
    OR has_table_privilege('remeslo_web','billing_document_change_log','TRUNCATE')
    OR NOT has_table_privilege('remeslo_web','payment_allocation_change_log','SELECT')
    OR NOT has_table_privilege('remeslo_web','payment_allocation_change_log','INSERT')
    OR has_table_privilege('remeslo_web','payment_allocation_change_log','UPDATE')
    OR has_table_privilege('remeslo_web','payment_allocation_change_log','DELETE')
    OR has_table_privilege('remeslo_web','payment_allocation_change_log','TRUNCATE') THEN
   RAISE EXCEPTION 'Finance change history must be append-only';
 END IF;
END $billing_security$;
