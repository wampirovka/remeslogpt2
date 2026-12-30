-- Zákaznické identity nesmí být čitelné napříč firmami jen na základě app.user_id.
-- Portál dostane samostatný ověřený DB kontext a vlastní RLS policy až při implementaci
-- portálové session guard vrstvy. Do té doby je přístup omezen na aktivní firemní kontext.
DROP POLICY IF EXISTS tenant ON customer_portal_identities;
CREATE POLICY tenant ON customer_portal_identities
  USING (company_id = app_company())
  WITH CHECK (company_id = app_company());

-- Tokeny zůstávají dostupné pouze v ověřeném kontextu firmy.
DROP POLICY IF EXISTS tenant ON customer_portal_access_tokens;
CREATE POLICY tenant ON customer_portal_access_tokens
  USING (company_id = app_company())
  WITH CHECK (company_id = app_company());
