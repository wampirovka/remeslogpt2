-- One-time portal invitation: verified-email binding, atomic redemption and revocation.
BEGIN;
UPDATE users SET email_verified=true
WHERE id IN ('00000000-0000-0000-0000-000000000020','00000000-0000-0000-0000-000000000021');

SET LOCAL ROLE remeslo_web;
SELECT set_config('app.user_id','00000000-0000-0000-0000-000000000020',true);
SELECT set_config('app.company_id','00000000-0000-0000-0000-000000000001',true);

DO $$
DECLARE
  v_customer_id uuid := '00000000-0000-0000-0000-000000000002';
  v_token_hash char(64) := repeat('a',64)::char(64);
  revoked_hash char(64) := repeat('b',64)::char(64);
  auto_revoked_hash char(64) := repeat('c',64)::char(64);
  payload jsonb;
  token_id uuid;
  identity_id uuid;
BEGIN
  token_id := portal_create_access_token(v_customer_id,'majitel@demo.cz',v_token_hash,now()+interval '1 day');
  -- Another verified account must not be able to consume the invitation.
  PERFORM set_config('app.user_id','00000000-0000-0000-0000-000000000021',true);
  BEGIN
    PERFORM portal_redeem_access_token(v_token_hash);
    RAISE EXCEPTION 'Invitation with mismatched verified email unexpectedly succeeded';
  EXCEPTION WHEN SQLSTATE '42501' THEN NULL;
  END;

  PERFORM set_config('app.user_id','00000000-0000-0000-0000-000000000020',true);
  PERFORM set_config('app.company_id','',true);
  payload := portal_redeem_access_token(v_token_hash);
  IF payload->>'customer_id' <> v_customer_id::text THEN
    RAISE EXCEPTION 'Redeemed invitation returned the wrong customer';
  END IF;
  IF jsonb_array_length(portal_customer_overview()) < 1 THEN
    RAISE EXCEPTION 'Redeemed customer identity is missing from portal overview';
  END IF;
  PERFORM portal_customer_send_job_message(
    '00000000-0000-0000-0000-000000000003',
    'Prosím o potvrzení termínu realizace.'
  );
  payload := portal_customer_job_messages('00000000-0000-0000-0000-000000000003');
  IF jsonb_array_length(payload) <> 1 OR payload->0->>'sender_type' <> 'customer' THEN
    RAISE EXCEPTION 'Customer portal message was not stored or returned correctly';
  END IF;

  BEGIN
    PERFORM portal_redeem_access_token(v_token_hash);
    RAISE EXCEPTION 'Invitation was redeemed more than once';
  EXCEPTION WHEN SQLSTATE '42501' THEN NULL;
  END;

  PERFORM set_config('app.company_id','00000000-0000-0000-0000-000000000001',true);
  PERFORM portal_create_access_token(v_customer_id,'majitel@demo.cz',revoked_hash,now()+interval '1 day');
  SELECT id INTO token_id FROM customer_portal_access_tokens cpat WHERE cpat.token_hash=revoked_hash;
  IF NOT portal_revoke_access_token(token_id) THEN
    RAISE EXCEPTION 'Unused invitation was not revoked';
  END IF;

  PERFORM portal_create_access_token(v_customer_id,'majitel@demo.cz',auto_revoked_hash,now()+interval '1 day');
  SELECT pi.id INTO identity_id FROM customer_portal_identities pi
  WHERE pi.company_id='00000000-0000-0000-0000-000000000001'
    AND pi.customer_id=v_customer_id AND pi.user_id='00000000-0000-0000-0000-000000000020';
  IF NOT portal_set_identity_status(identity_id,'disabled') THEN
    RAISE EXCEPTION 'Active portal identity was not disabled';
  END IF;
  IF jsonb_array_length(portal_customer_overview()) <> 0 THEN
    RAISE EXCEPTION 'Disabled portal identity still has customer access';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM customer_portal_access_tokens cpat WHERE cpat.token_hash=auto_revoked_hash AND revoked_at IS NOT NULL) THEN
    RAISE EXCEPTION 'Disabling identity did not revoke unused invitations';
  END IF;
  PERFORM portal_set_identity_status(identity_id,'active');
  IF jsonb_array_length(portal_customer_overview()) < 1 THEN
    RAISE EXCEPTION 'Explicit identity reactivation did not restore access';
  END IF;

  PERFORM set_config('app.company_id','',true);
  BEGIN
    PERFORM portal_redeem_access_token(revoked_hash);
    RAISE EXCEPTION 'Revoked invitation unexpectedly succeeded';
  EXCEPTION WHEN SQLSTATE '42501' THEN NULL;
  END;
END $$;
ROLLBACK;
