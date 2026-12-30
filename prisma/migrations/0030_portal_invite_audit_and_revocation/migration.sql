-- Audit invitation lifecycle and provide an owner/admin-scoped revocation operation.
CREATE OR REPLACE FUNCTION portal_create_access_token(
  p_customer_id uuid,
  p_email varchar(320),
  p_token_hash char(64),
  p_expires_at timestamptz
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_user_id uuid := app_user();
  v_company_id uuid := app_company();
  v_membership_id uuid;
  v_token_id uuid := gen_random_uuid();
  v_email varchar(320) := lower(trim(p_email));
BEGIN
  IF v_user_id IS NULL OR v_company_id IS NULL THEN
    RAISE EXCEPTION 'Company authentication required.' USING ERRCODE='42501';
  END IF;
  IF v_email IS NULL OR length(v_email) NOT BETWEEN 3 AND 320
     OR v_email !~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$' THEN
    RAISE EXCEPTION 'A valid customer email is required.' USING ERRCODE='22023';
  END IF;
  IF p_token_hash IS NULL OR p_token_hash !~ '^[0-9a-f]{64}$' THEN
    RAISE EXCEPTION 'Invalid token hash.' USING ERRCODE='22023';
  END IF;
  IF p_expires_at <= now() OR p_expires_at > now() + interval '7 days' THEN
    RAISE EXCEPTION 'Invitation expiry must be within seven days.' USING ERRCODE='22023';
  END IF;

  SELECT m.id INTO v_membership_id
  FROM memberships m
  JOIN roles r ON r.company_id=m.company_id AND r.id=m.role_id
  WHERE m.company_id=v_company_id AND m.user_id=v_user_id AND m.status='active'
    AND (r.system_key IN ('OWNER','ADMIN') OR EXISTS (
      SELECT 1 FROM role_permissions rp
      WHERE rp.company_id=m.company_id AND rp.role_id=m.role_id
        AND rp.permission_code='customers.portal.manage'
    ))
  LIMIT 1;
  IF v_membership_id IS NULL THEN
    RAISE EXCEPTION 'Portal management permission required.' USING ERRCODE='42501';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM customers c
    WHERE c.company_id=v_company_id AND c.id=p_customer_id AND c.archived_at IS NULL
  ) THEN
    RAISE EXCEPTION 'Customer not found.' USING ERRCODE='P0002';
  END IF;

  INSERT INTO customer_portal_access_tokens(
    id,company_id,customer_id,job_id,token_hash,requested_email,expires_at,created_by
  ) VALUES (
    v_token_id,v_company_id,p_customer_id,NULL,p_token_hash,v_email,p_expires_at,v_membership_id
  );

  INSERT INTO audit_logs(id,company_id,user_id,action,entity,entity_id,data)
  VALUES(gen_random_uuid(),v_company_id,v_user_id,'customer_portal.invite_created',
    'customer_portal_access_token',v_token_id,
    jsonb_build_object('customer_id',p_customer_id,'email',v_email,'expires_at',p_expires_at));

  RETURN v_token_id;
END;
$$;

CREATE OR REPLACE FUNCTION portal_redeem_access_token(p_token_hash char(64))
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_user_id uuid := app_user();
  v_email text;
  v_email_verified boolean;
  v_token customer_portal_access_tokens%ROWTYPE;
  v_identity_id uuid;
  v_customer_name text;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required.' USING ERRCODE='42501';
  END IF;
  IF p_token_hash IS NULL OR p_token_hash !~ '^[0-9a-f]{64}$' THEN
    RAISE EXCEPTION 'Invalid invitation.' USING ERRCODE='22023';
  END IF;

  SELECT lower(email), email_verified INTO v_email, v_email_verified
  FROM users WHERE id=v_user_id;
  IF NOT FOUND OR v_email_verified IS DISTINCT FROM TRUE THEN
    RAISE EXCEPTION 'A verified email address is required.' USING ERRCODE='42501';
  END IF;

  SELECT * INTO v_token
  FROM customer_portal_access_tokens
  WHERE token_hash=p_token_hash
  FOR UPDATE;
  IF NOT FOUND OR v_token.used_at IS NOT NULL OR v_token.revoked_at IS NOT NULL
     OR v_token.expires_at <= now() THEN
    RAISE EXCEPTION 'Invitation is invalid, expired, or already used.' USING ERRCODE='42501';
  END IF;
  IF v_email <> lower(v_token.requested_email) THEN
    RAISE EXCEPTION 'Sign in with the email address that received this invitation.' USING ERRCODE='42501';
  END IF;

  INSERT INTO customer_portal_identities(id,company_id,customer_id,user_id,status)
  VALUES(gen_random_uuid(),v_token.company_id,v_token.customer_id,v_user_id,'active')
  ON CONFLICT(company_id,customer_id,user_id)
  DO UPDATE SET status='active', updated_at=now()
    WHERE customer_portal_identities.status='invited'
  RETURNING id INTO v_identity_id;

  IF v_identity_id IS NULL THEN
    SELECT id INTO v_identity_id
    FROM customer_portal_identities
    WHERE company_id=v_token.company_id AND customer_id=v_token.customer_id
      AND user_id=v_user_id AND status='active';
  END IF;
  IF v_identity_id IS NULL THEN
    RAISE EXCEPTION 'This portal access is disabled and cannot be reactivated by an invitation.' USING ERRCODE='42501';
  END IF;

  UPDATE customer_portal_access_tokens SET used_at=now()
  WHERE id=v_token.id AND used_at IS NULL AND revoked_at IS NULL;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Invitation was already consumed.' USING ERRCODE='40001';
  END IF;

  INSERT INTO audit_logs(id,company_id,user_id,action,entity,entity_id,data)
  VALUES(gen_random_uuid(),v_token.company_id,v_user_id,'customer_portal.invite_redeemed',
    'customer_portal_identity',v_identity_id,
    jsonb_build_object('customer_id',v_token.customer_id,'invite_id',v_token.id));

  SELECT name INTO v_customer_name FROM customers
  WHERE company_id=v_token.company_id AND id=v_token.customer_id;

  RETURN jsonb_build_object(
    'company_id',v_token.company_id,
    'customer_id',v_token.customer_id,
    'customer_name',v_customer_name
  );
END;
$$;

CREATE OR REPLACE FUNCTION portal_revoke_access_token(p_token_id uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_user_id uuid := app_user();
  v_company_id uuid := app_company();
  v_token customer_portal_access_tokens%ROWTYPE;
  v_allowed boolean;
BEGIN
  IF v_user_id IS NULL OR v_company_id IS NULL THEN
    RAISE EXCEPTION 'Company authentication required.' USING ERRCODE='42501';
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

  SELECT * INTO v_token FROM customer_portal_access_tokens
  WHERE company_id=v_company_id AND id=p_token_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Invitation not found.' USING ERRCODE='P0002';
  END IF;
  IF v_token.used_at IS NOT NULL THEN
    RAISE EXCEPTION 'A used invitation cannot be revoked.' USING ERRCODE='55000';
  END IF;
  IF v_token.revoked_at IS NOT NULL THEN
    RETURN false;
  END IF;

  UPDATE customer_portal_access_tokens SET revoked_at=now()
  WHERE company_id=v_company_id AND id=p_token_id AND revoked_at IS NULL;

  INSERT INTO audit_logs(id,company_id,user_id,action,entity,entity_id,data)
  VALUES(gen_random_uuid(),v_company_id,v_user_id,'customer_portal.invite_revoked',
    'customer_portal_access_token',p_token_id,
    jsonb_build_object('customer_id',v_token.customer_id,'email',v_token.requested_email));

  RETURN true;
END;
$$;

REVOKE ALL ON FUNCTION portal_revoke_access_token(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION portal_revoke_access_token(uuid) TO remeslo_app;
