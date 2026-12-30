-- Customer-controlled publication of selected diary entries and their attachments.
ALTER TABLE diary_entries
  ADD COLUMN customer_visible boolean NOT NULL DEFAULT false;

CREATE INDEX diary_entries_customer_visible_idx
  ON diary_entries(company_id, job_id, occurred_at DESC)
  WHERE customer_visible = true AND voided_at IS NULL;

CREATE OR REPLACE FUNCTION portal_customer_job_diary(p_job_id uuid)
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

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id',d.id,
    'occurred_at',d.occurred_at,
    'text',rev.text,
    'attachments',COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'id',fa.id,'caption',fa.caption,'mime_type',f.mime_type,
        'filename',f.original_filename,'size_bytes',f.size_bytes
      ) ORDER BY fa.sort_order,fa.created_at)
      FROM file_attachments fa
      JOIN files f ON f.company_id=fa.company_id AND f.id=fa.file_id
      WHERE fa.company_id=d.company_id AND fa.diary_entry_id=d.id
        AND fa.customer_visible=true AND f.status='ready'
        AND f.storage_provider='local'
    ),'[]'::jsonb)
  ) ORDER BY d.occurred_at DESC,d.received_at DESC),'[]'::jsonb)
  INTO v_payload
  FROM diary_entries d
  JOIN jobs j ON j.company_id=d.company_id AND j.id=d.job_id
  JOIN customer_portal_identities pi
    ON pi.company_id=d.company_id AND pi.customer_id=j.customer_id
   AND pi.user_id=v_user_id AND pi.status='active'
  JOIN LATERAL (
    SELECT r.text FROM diary_entry_revisions r
    WHERE r.company_id=d.company_id AND r.entry_id=d.id
    ORDER BY r.revision DESC LIMIT 1
  ) rev ON true
  WHERE d.job_id=p_job_id AND d.customer_visible=true AND d.voided_at IS NULL
    AND j.archived_at IS NULL
    AND EXISTS (
      SELECT 1 FROM customer_portal_identities active_identity
      WHERE active_identity.company_id=d.company_id
        AND active_identity.customer_id=j.customer_id
        AND active_identity.user_id=v_user_id
        AND active_identity.status='active'
    );

  RETURN v_payload;
END;
$$;

CREATE OR REPLACE FUNCTION portal_customer_attachment_payload(p_attachment_id uuid)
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
    'company_id',f.company_id,'storage_key',f.storage_key,
    'mime_type',f.mime_type,'size_bytes',f.size_bytes,
    'original_filename',f.original_filename
  ) INTO v_payload
  FROM file_attachments fa
  JOIN files f ON f.company_id=fa.company_id AND f.id=fa.file_id
  JOIN diary_entries d ON d.company_id=fa.company_id AND d.id=fa.diary_entry_id
  JOIN jobs j ON j.company_id=d.company_id AND j.id=d.job_id
  JOIN customer_portal_identities pi
    ON pi.company_id=j.company_id AND pi.customer_id=j.customer_id
   AND pi.user_id=v_user_id AND pi.status='active'
  WHERE fa.id=p_attachment_id AND fa.customer_visible=true
    AND d.customer_visible=true AND d.voided_at IS NULL
    AND j.archived_at IS NULL AND f.status='ready'
    AND f.storage_provider='local';

  RETURN v_payload;
END;
$$;

REVOKE ALL ON FUNCTION portal_customer_job_diary(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION portal_customer_attachment_payload(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION portal_customer_job_diary(uuid) TO remeslo_app;
GRANT EXECUTE ON FUNCTION portal_customer_attachment_payload(uuid) TO remeslo_app;
