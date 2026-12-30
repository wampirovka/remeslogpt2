-- Customer portal: narrowly scoped SECURITY DEFINER entry points.
-- The caller identity comes only from the authenticated server session in app.user_id.
CREATE OR REPLACE FUNCTION portal_offer_payload(p_offer_id uuid)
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

  SELECT jsonb_build_object(
    'offer_id', o.id,
    'offer_number', o.offer_number,
    'offer_status', o.status,
    'company_name', co.name,
    'job_number', j.job_number,
    'job_title', j.title,
    'version_id', v.id,
    'version_number', v.version_number,
    'title', v.title,
    'scope_description', v.scope_description,
    'issued_on', v.issued_on,
    'valid_until', v.valid_until,
    'currency', v.currency,
    'subtotal', v.subtotal,
    'discount_total', v.discount_total,
    'total', v.total,
    'payment_terms', v.payment_terms,
    'delivery_terms', v.delivery_terms,
    'note', v.note,
    'items', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'description', i.description, 'quantity', i.quantity, 'unit', i.unit,
        'unit_price', i.unit_price, 'discount_percent', i.discount_percent,
        'line_total', i.line_total
      ) ORDER BY i.sort_order)
      FROM offer_items i
      WHERE i.company_id=v.company_id AND i.version_id=v.id
    ), '[]'::jsonb),
    'decision', (
      SELECT jsonb_build_object('decision', d.decision, 'comment', d.comment, 'decided_at', d.decided_at)
      FROM offer_decisions d
      WHERE d.company_id=o.company_id AND d.offer_version_id=v.id
    )
  )
  INTO v_payload
  FROM offers o
  JOIN jobs j ON j.company_id=o.company_id AND j.id=o.job_id
  JOIN companies co ON co.id=o.company_id
  JOIN customer_portal_identities pi
    ON pi.company_id=o.company_id AND pi.customer_id=j.customer_id
   AND pi.user_id=v_user_id AND pi.status='active'
  JOIN LATERAL (
    SELECT ov.* FROM offer_versions ov
    WHERE ov.company_id=o.company_id AND ov.offer_id=o.id AND ov.status='published'
    ORDER BY ov.version_number DESC LIMIT 1
  ) v ON true
  WHERE o.id=p_offer_id
    AND o.status NOT IN ('withdrawn','expired');

  RETURN v_payload;
END;
$$;

CREATE OR REPLACE FUNCTION portal_decide_offer(
  p_offer_id uuid,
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
  v_version_id uuid;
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

  SELECT o.company_id, pi.id, v.id
    INTO v_company_id, v_identity_id, v_version_id
  FROM offers o
  JOIN jobs j ON j.company_id=o.company_id AND j.id=o.job_id
  JOIN customer_portal_identities pi
    ON pi.company_id=o.company_id AND pi.customer_id=j.customer_id
   AND pi.user_id=v_user_id AND pi.status='active'
  JOIN LATERAL (
    SELECT ov.id FROM offer_versions ov
    WHERE ov.company_id=o.company_id AND ov.offer_id=o.id AND ov.status='published'
    ORDER BY ov.version_number DESC LIMIT 1
  ) v ON true
  WHERE o.id=p_offer_id AND o.status NOT IN ('withdrawn','expired')
  FOR UPDATE OF o;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Offer not found or customer access is inactive.' USING ERRCODE='42501';
  END IF;

  INSERT INTO offer_decisions(
    id,company_id,offer_id,offer_version_id,customer_portal_identity_id,decision,comment
  ) VALUES (
    gen_random_uuid(),v_company_id,p_offer_id,v_version_id,v_identity_id,p_decision,
    nullif(trim(p_comment),'')
  )
  RETURNING * INTO v_decision;

  UPDATE offers SET status=CASE WHEN p_decision='accepted' THEN 'accepted'::"OfferStatus"
                                ELSE 'rejected'::"OfferStatus" END,
                    updated_at=now(), version=version+1
  WHERE company_id=v_company_id AND id=p_offer_id;

  RETURN jsonb_build_object(
    'decision',v_decision.decision,'comment',v_decision.comment,'decided_at',v_decision.decided_at,
    'version_id',v_version_id
  );
END;
$$;

REVOKE ALL ON FUNCTION portal_offer_payload(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION portal_decide_offer(uuid,"OfferDecisionType",varchar) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION portal_offer_payload(uuid) TO remeslo_app;
GRANT EXECUTE ON FUNCTION portal_decide_offer(uuid,"OfferDecisionType",varchar) TO remeslo_app;
