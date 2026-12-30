-- Explicit, audited activation/deactivation of customer portal identities.
CREATE OR REPLACE FUNCTION portal_set_identity_status(
  p_identity_id uuid,
  p_status "CustomerPortalIdentityStatus"
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_user_id uuid := app_user();
  v_company_id uuid := app_company();
  v_identity customer_portal_identities%ROWTYPE;
  v_email text;
  v_allowed boolean;
BEGIN
  IF v_user_id IS NULL OR v_company_id IS NULL THEN
    RAISE EXCEPTION 'Company authentication required.' USING ERRCODE='42501';
  END IF;
  IF p_status NOT IN ('active','disabled') THEN
    RAISE EXCEPTION 'Only active or disabled identity states can be set.' USING ERRCODE='22023';
  END IF;

  SELECT EXISTS (
    SELECT 1
    FROM memberships m
    JOIN roles r ON r.company_id=m.company_id AND r.id=m.role_id
    WHERE m.company_id=v_company_id AND m.user_id=v_user_id AND m.status='active'
      AND (r.system_key IN ('OWNER','ADMIN') OR EXISTS (
        SELECT 1 FROM role_permissions rp
        WHERE rp.company_id=m.company_id AND rp.role_id=m.role_id
          AND rp.permission_code='customers.portal.manage'
      ))
  ) INTO v_allowed;
  IF NOT v_allowed THEN
    RAISE EXCEPTION 'Portal management permission required.' USING ERRCODE='42501';
  END IF;

  SELECT * INTO v_identity
  FROM customer_portal_identities
  WHERE company_id=v_company_id AND id=p_identity_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Portal identity not found.' USING ERRCODE='P0002';
  END IF;
  IF v_identity.status=p_status THEN
    RETURN false;
  END IF;

  UPDATE customer_portal_identities
  SET status=p_status,updated_at=now()
  WHERE company_id=v_company_id AND id=p_identity_id;

  IF p_status='disabled' THEN
    SELECT lower(email) INTO v_email FROM users WHERE id=v_identity.user_id;
    UPDATE customer_portal_access_tokens
    SET revoked_at=now()
    WHERE company_id=v_company_id AND customer_id=v_identity.customer_id
      AND lower(requested_email)=v_email AND used_at IS NULL AND revoked_at IS NULL;
  END IF;

  INSERT INTO audit_logs(id,company_id,user_id,action,entity,entity_id,data)
  VALUES(gen_random_uuid(),v_company_id,v_user_id,
    CASE WHEN p_status='disabled' THEN 'customer_portal.identity_disabled'
         ELSE 'customer_portal.identity_activated' END,
    'customer_portal_identity',p_identity_id,
    jsonb_build_object('customer_id',v_identity.customer_id,'target_user_id',v_identity.user_id,
      'previous_status',v_identity.status,'new_status',p_status));

  RETURN true;
END;
$$;

REVOKE ALL ON FUNCTION portal_set_identity_status(uuid,"CustomerPortalIdentityStatus") FROM PUBLIC;
GRANT EXECUTE ON FUNCTION portal_set_identity_status(uuid,"CustomerPortalIdentityStatus") TO remeslo_app;
