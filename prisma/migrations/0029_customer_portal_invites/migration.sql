-- Secure, one-time customer portal invitations.
INSERT INTO permissions(code, description)
VALUES ('customers.portal.manage', 'Spravovat přístup zákazníků do portálu')
ON CONFLICT (code) DO NOTHING;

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

  SELECT name INTO v_customer_name FROM customers
  WHERE company_id=v_token.company_id AND id=v_token.customer_id;

  RETURN jsonb_build_object(
    'company_id',v_token.company_id,
    'customer_id',v_token.customer_id,
    'customer_name',v_customer_name
  );
END;
$$;

REVOKE ALL ON FUNCTION portal_create_access_token(uuid,varchar,char,timestamptz) FROM PUBLIC;
REVOKE ALL ON FUNCTION portal_redeem_access_token(char) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION portal_create_access_token(uuid,varchar,char,timestamptz) TO remeslo_app;
GRANT EXECUTE ON FUNCTION portal_redeem_access_token(char) TO remeslo_app;

CREATE OR REPLACE FUNCTION portal_customer_overview()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_user_id uuid := app_user();
  v_payload jsonb;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required.' USING ERRCODE='42501';
  END IF;

  SELECT COALESCE(jsonb_agg(
    jsonb_build_object(
      'company_id',co.id,
      'company_name',co.name,
      'customer_id',c.id,
      'customer_name',c.name,
      'jobs',COALESCE((
        SELECT jsonb_agg(jsonb_build_object(
          'id',j.id,'job_number',j.job_number,'title',j.title,'status',j.status,
          'offers',COALESCE((
            SELECT jsonb_agg(jsonb_build_object(
              'id',o.id,'offer_number',o.offer_number,'status',o.status,
              'version_id',ov.id,'title',ov.title,'total',ov.total,'currency',ov.currency,
              'valid_until',ov.valid_until
            ) ORDER BY o.created_at DESC)
            FROM offers o
            JOIN LATERAL (
              SELECT v.id,v.title,v.total,v.currency,v.valid_until
              FROM offer_versions v
              WHERE v.company_id=o.company_id AND v.offer_id=o.id AND v.status='published'
              ORDER BY v.version_number DESC LIMIT 1
            ) ov ON true
            WHERE o.company_id=j.company_id AND o.job_id=j.id
              AND o.status NOT IN ('withdrawn','expired')
          ),'[]'::jsonb)
        ) ORDER BY j.created_at DESC)
        FROM jobs j
        WHERE j.company_id=c.company_id AND j.customer_id=c.id AND j.archived_at IS NULL
      ),'[]'::jsonb)
    ) ORDER BY co.name,c.name
  ),'[]'::jsonb)
  INTO v_payload
  FROM customer_portal_identities pi
  JOIN customers c ON c.company_id=pi.company_id AND c.id=pi.customer_id
  JOIN companies co ON co.id=pi.company_id
  WHERE pi.user_id=v_user_id AND pi.status='active' AND c.archived_at IS NULL;

  RETURN v_payload;
END;
$$;
REVOKE ALL ON FUNCTION portal_customer_overview() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION portal_customer_overview() TO remeslo_app;
