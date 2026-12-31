-- Enforce sender identity and append-only semantics at the database boundary.
CREATE FUNCTION guard_portal_job_message_insert()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE v_job_customer uuid;
BEGIN
  SELECT customer_id INTO v_job_customer FROM jobs
   WHERE company_id=NEW.company_id AND id=NEW.job_id AND archived_at IS NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'Job is unavailable.' USING ERRCODE='42501'; END IF;

  IF NEW.sender_membership_id IS NOT NULL THEN
    IF NOT EXISTS (
      SELECT 1 FROM memberships m
      WHERE m.company_id=NEW.company_id AND m.id=NEW.sender_membership_id
        AND m.user_id=NEW.sender_user_id AND m.status='active'
    ) THEN RAISE EXCEPTION 'Invalid company message sender.' USING ERRCODE='42501'; END IF;
  ELSE
    IF NOT EXISTS (
      SELECT 1 FROM customer_portal_identities pi
      WHERE pi.company_id=NEW.company_id AND pi.id=NEW.sender_portal_identity_id
        AND pi.customer_id=v_job_customer AND pi.user_id=NEW.sender_user_id
        AND pi.status='active'
    ) THEN RAISE EXCEPTION 'Invalid customer portal message sender.' USING ERRCODE='42501'; END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER portal_job_messages_insert_guard
BEFORE INSERT ON portal_job_messages
FOR EACH ROW EXECUTE FUNCTION guard_portal_job_message_insert();

CREATE FUNCTION prevent_portal_job_message_mutation()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Portal messages are append-only.' USING ERRCODE='55000';
END $$;
CREATE TRIGGER portal_job_messages_immutable
BEFORE UPDATE OR DELETE ON portal_job_messages
FOR EACH ROW EXECUTE FUNCTION prevent_portal_job_message_mutation();
