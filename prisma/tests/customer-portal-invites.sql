-- One-time portal invitation: verified-email binding, atomic redemption and revocation.
BEGIN;
UPDATE users SET email_verified=true
WHERE id IN ('00000000-0000-0000-0000-000000000020','00000000-0000-0000-0000-000000000021');

SET LOCAL ROLE remeslo_web;
SELECT set_config('app.user_id','00000000-0000-0000-0000-000000000020',true);
SELECT set_config('app.company_id','00000000-0000-0000-0000-000000000001',true);

DO $$
DECLARE
  customer_id uuid := '00000000-0000-0000-0000-000000000002';
  token_hash char(64) := repeat('a',64)::char(64);
  revoked_hash char(64) := repeat('b',64)::char(64);
  payload jsonb;
  token_id uuid;
BEGIN
  token_id := portal_create_access_token(customer_id,'majitel@demo.cz',token_hash,now()+interval '1 day');
  -- Another verified account must not be able to consume the invitation.
  PERFORM set_config('app.user_id','00000000-0000-0000-0000-000000000021',true);
  BEGIN
    PERFORM portal_redeem_access_token(token_hash);
    RAISE EXCEPTION 'Invitation with mismatched verified email unexpectedly succeeded';
  EXCEPTION WHEN SQLSTATE '42501' THEN NULL;
  END;

  PERFORM set_config('app.user_id','00000000-0000-0000-0000-000000000020',true);
  PERFORM set_config('app.company_id','',true);
  payload := portal_redeem_access_token(token_hash);
  IF payload->>'customer_id' <> customer_id::text THEN
    RAISE EXCEPTION 'Redeemed invitation returned the wrong customer';
  END IF;
  IF jsonb_array_length(portal_customer_overview()) < 1 THEN
    RAISE EXCEPTION 'Redeemed customer identity is missing from portal overview';
  END IF;

  BEGIN
    PERFORM portal_redeem_access_token(token_hash);
    RAISE EXCEPTION 'Invitation was redeemed more than once';
  EXCEPTION WHEN SQLSTATE '42501' THEN NULL;
  END;

  PERFORM set_config('app.company_id','00000000-0000-0000-0000-000000000001',true);
  PERFORM portal_create_access_token(customer_id,'majitel@demo.cz',revoked_hash,now()+interval '1 day');
  SELECT id INTO token_id FROM customer_portal_access_tokens WHERE token_hash=revoked_hash;
  IF NOT portal_revoke_access_token(token_id) THEN
    RAISE EXCEPTION 'Unused invitation was not revoked';
  END IF;
  PERFORM set_config('app.company_id','',true);
  BEGIN
    PERFORM portal_redeem_access_token(revoked_hash);
    RAISE EXCEPTION 'Revoked invitation unexpectedly succeeded';
  EXCEPTION WHEN SQLSTATE '42501' THEN NULL;
  END;
END $$;
ROLLBACK;
