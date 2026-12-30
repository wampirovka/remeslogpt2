-- Bind a customer decision to the exact version the customer reviewed.
CREATE OR REPLACE FUNCTION portal_decide_offer(
  p_offer_id uuid,
  p_offer_version_id uuid,
  p_decision "OfferDecisionType",
  p_comment varchar(2000) DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_user_id uuid := app_user();
  v_company_id uuid;
  v_identity_id uuid;
  v_latest_version_id uuid;
  v_valid_until date;
  v_decision offer_decisions%ROWTYPE;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required.' USING ERRCODE='42501';
  END IF;
  IF p_decision NOT IN ('accepted','rejected') THEN
    RAISE EXCEPTION 'Invalid offer decision.' USING ERRCODE='22023';
  END IF;
  IF length(coalesce(p_comment,'')) > 2000 THEN
    RAISE EXCEPTION 'Comment is too long.' USING ERRCODE='22001';
  END IF;

  SELECT o.company_id, pi.id
    INTO v_company_id, v_identity_id
  FROM offers o
  JOIN jobs j ON j.company_id=o.company_id AND j.id=o.job_id
  JOIN customer_portal_identities pi
    ON pi.company_id=o.company_id AND pi.customer_id=j.customer_id
   AND pi.user_id=v_user_id AND pi.status='active'
  WHERE o.id=p_offer_id AND o.status NOT IN ('withdrawn','expired')
  FOR UPDATE OF o;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Offer not found or customer access is inactive.' USING ERRCODE='42501';
  END IF;

  SELECT id,valid_until INTO v_latest_version_id,v_valid_until
  FROM offer_versions
  WHERE company_id=v_company_id AND offer_id=p_offer_id AND status='published'
  ORDER BY version_number DESC LIMIT 1
  FOR SHARE;

  IF v_latest_version_id IS DISTINCT FROM p_offer_version_id THEN
    RAISE EXCEPTION 'The offer has changed. Reload the current version before deciding.' USING ERRCODE='40001';
  END IF;
  IF v_valid_until IS NOT NULL AND v_valid_until < CURRENT_DATE THEN
    RAISE EXCEPTION 'Offer has expired.' USING ERRCODE='55000';
  END IF;

  INSERT INTO offer_decisions(
    id,company_id,offer_id,offer_version_id,customer_portal_identity_id,decision,comment
  ) VALUES (
    gen_random_uuid(),v_company_id,p_offer_id,p_offer_version_id,v_identity_id,p_decision,
    nullif(trim(p_comment),'')
  )
  RETURNING * INTO v_decision;

  UPDATE offers SET status=CASE WHEN p_decision='accepted' THEN 'accepted'::"OfferStatus"
                                ELSE 'rejected'::"OfferStatus" END,
                    updated_at=now(), version=version+1
  WHERE company_id=v_company_id AND id=p_offer_id;

  RETURN jsonb_build_object(
    'decision',v_decision.decision,'comment',v_decision.comment,'decided_at',v_decision.decided_at,
    'version_id',p_offer_version_id
  );
END;
$$;

REVOKE ALL ON FUNCTION portal_decide_offer(uuid,"OfferDecisionType",varchar) FROM PUBLIC, remeslo_app;
REVOKE ALL ON FUNCTION portal_decide_offer(uuid,uuid,"OfferDecisionType",varchar) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION portal_decide_offer(uuid,uuid,"OfferDecisionType",varchar) TO remeslo_app;
