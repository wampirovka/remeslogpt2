-- Členství a oprávnění rolí jsou bezpečnostní hranice.
-- Aplikační DB login je nesmí měnit přímo: jinak by chyba v aplikačním
-- endpointu mohla povýšit uživatele na OWNER nebo přidat si permissions.
REVOKE INSERT, UPDATE, DELETE ON memberships FROM remeslo_app;
GRANT SELECT ON memberships TO remeslo_app;

REVOKE INSERT, UPDATE, DELETE ON role_permissions FROM remeslo_app;
GRANT SELECT ON role_permissions TO remeslo_app;

COMMENT ON TABLE memberships IS
  'Zápis členství je vyhrazen důvěryhodnému provisioning procesu; web role má pouze SELECT.';
COMMENT ON TABLE role_permissions IS
  'Změny mapování oprávnění rolí jsou vyhrazeny důvěryhodnému provisioning procesu; web role má pouze SELECT.';
