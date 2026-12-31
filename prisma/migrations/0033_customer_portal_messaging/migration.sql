-- Secure append-only conversation between a customer and the assigned company team.
CREATE TABLE portal_job_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL,
  job_id uuid NOT NULL,
  sender_user_id uuid NOT NULL,
  sender_membership_id uuid,
  sender_portal_identity_id uuid,
  body varchar(4000) NOT NULL CHECK (length(btrim(body)) BETWEEN 1 AND 4000),
  created_at timestamptz(3) NOT NULL DEFAULT now(),
  CONSTRAINT portal_job_messages_company_id_uq UNIQUE(company_id,id),
  CONSTRAINT portal_job_messages_job_fk FOREIGN KEY(company_id,job_id)
    REFERENCES jobs(company_id,id) ON DELETE RESTRICT,
  CONSTRAINT portal_job_messages_user_fk FOREIGN KEY(sender_user_id)
    REFERENCES users(id) ON DELETE RESTRICT,
  CONSTRAINT portal_job_messages_membership_fk FOREIGN KEY(company_id,sender_membership_id)
    REFERENCES memberships(company_id,id) ON DELETE RESTRICT,
  CONSTRAINT portal_job_messages_identity_fk FOREIGN KEY(company_id,sender_portal_identity_id)
    REFERENCES customer_portal_identities(company_id,id) ON DELETE RESTRICT,
  CONSTRAINT portal_job_messages_sender_chk CHECK (
    (sender_membership_id IS NOT NULL AND sender_portal_identity_id IS NULL)
    OR (sender_membership_id IS NULL AND sender_portal_identity_id IS NOT NULL)
  )
);
CREATE INDEX portal_job_messages_thread_idx ON portal_job_messages(company_id,job_id,created_at,id);
ALTER TABLE portal_job_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE portal_job_messages FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON portal_job_messages USING(company_id=app_company()) WITH CHECK(company_id=app_company());
REVOKE ALL ON portal_job_messages FROM PUBLIC, remeslo_app;
GRANT SELECT,INSERT ON portal_job_messages TO remeslo_app;

CREATE FUNCTION portal_customer_job_messages(p_job_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE v_user_id uuid := app_user(); v_payload jsonb;
BEGIN
  IF v_user_id IS NULL THEN RAISE EXCEPTION 'Authentication required.' USING ERRCODE='42501'; END IF;
  IF NOT EXISTS (
    SELECT 1 FROM jobs j JOIN customer_portal_identities pi
      ON pi.company_id=j.company_id AND pi.customer_id=j.customer_id
    WHERE j.id=p_job_id AND j.archived_at IS NULL
      AND pi.user_id=v_user_id AND pi.status='active'
  ) THEN RAISE EXCEPTION 'Portal access denied.' USING ERRCODE='42501'; END IF;
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id',m.id,'body',m.body,'created_at',m.created_at,
    'sender_type',CASE WHEN m.sender_portal_identity_id IS NULL THEN 'company' ELSE 'customer' END,
    'sender_name',u.name
  ) ORDER BY m.created_at,m.id),'[]'::jsonb)
  INTO v_payload
  FROM portal_job_messages m JOIN users u ON u.id=m.sender_user_id
  JOIN jobs j ON j.company_id=m.company_id AND j.id=m.job_id
  JOIN customer_portal_identities pi ON pi.company_id=j.company_id
    AND pi.customer_id=j.customer_id AND pi.user_id=v_user_id AND pi.status='active'
  WHERE m.job_id=p_job_id;
  RETURN v_payload;
END $$;

CREATE FUNCTION portal_customer_send_job_message(p_job_id uuid,p_body varchar)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE v_user_id uuid := app_user(); v_identity_id uuid; v_company_id uuid; v_message_id uuid;
BEGIN
  IF v_user_id IS NULL OR length(btrim(p_body)) NOT BETWEEN 1 AND 4000 THEN
    RAISE EXCEPTION 'Invalid message.' USING ERRCODE='22023';
  END IF;
  SELECT j.company_id,pi.id INTO v_company_id,v_identity_id
  FROM jobs j JOIN customer_portal_identities pi
    ON pi.company_id=j.company_id AND pi.customer_id=j.customer_id
  WHERE j.id=p_job_id AND j.archived_at IS NULL
    AND pi.user_id=v_user_id AND pi.status='active'
  FOR UPDATE OF pi;
  IF NOT FOUND THEN RAISE EXCEPTION 'Portal access denied.' USING ERRCODE='42501'; END IF;
  INSERT INTO portal_job_messages(company_id,job_id,sender_user_id,sender_portal_identity_id,body)
  VALUES(v_company_id,p_job_id,v_user_id,v_identity_id,btrim(p_body))
  RETURNING id INTO v_message_id;
  RETURN v_message_id;
END $$;

REVOKE ALL ON FUNCTION portal_customer_job_messages(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION portal_customer_send_job_message(uuid,varchar) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION portal_customer_job_messages(uuid) TO remeslo_app;
GRANT EXECUTE ON FUNCTION portal_customer_send_job_message(uuid,varchar) TO remeslo_app;

INSERT INTO permissions(code,description)
VALUES ('jobs.portal_messages','Číst a odesílat zprávy zákaznického portálu')
ON CONFLICT(code) DO NOTHING;
