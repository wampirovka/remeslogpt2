-- Offers V1: tenant and immutable publication invariants.
BEGIN;
DO $$
DECLARE
  c uuid := '00000000-0000-0000-0000-000000000001';
  j uuid := '00000000-0000-0000-0000-000000000050';
  m uuid := '00000000-0000-0000-0000-000000000040';
  o uuid := '00000000-0000-0000-0000-000000000801';
  v uuid := '00000000-0000-0000-0000-000000000802';
  i uuid := '00000000-0000-0000-0000-000000000803';
BEGIN
  INSERT INTO offers(id,company_id,job_id,offer_number,created_by)
  VALUES(o,c,j,'NAB-2027-001',m);
  INSERT INTO offer_versions(id,company_id,offer_id,version_number,title,issued_on,customer_snapshot,company_snapshot,created_by)
  VALUES(v,c,o,1,'Základní nabídka',CURRENT_DATE,'{}','{}',m);
  INSERT INTO offer_items(id,company_id,version_id,description,quantity,unit_price,line_total)
  VALUES(i,c,v,'Montáž',1,12500,12500);
  -- Drafts must remain editable, including adding/removing items and recalculated totals.
  INSERT INTO offer_items(id,company_id,version_id,description,quantity,unit_price,line_total)
  VALUES('00000000-0000-0000-0000-000000000807',c,v,'Doplňková práce',1,500,500);
  DELETE FROM offer_items WHERE id='00000000-0000-0000-0000-000000000807';
  UPDATE offer_versions SET title='Aktualizovaná nabídka',subtotal=12500,total=12500 WHERE id=v;
  BEGIN
    INSERT INTO offer_versions(id,company_id,offer_id,version_number,status,title,issued_on,customer_snapshot,company_snapshot,created_by,published_at,published_by)
    VALUES('00000000-0000-0000-0000-000000000806',c,o,9,'published','Neplatná publikace',CURRENT_DATE,'{}','{}',m,now(),m);
    RAISE EXCEPTION 'Published version INSERT unexpectedly succeeded';
  EXCEPTION WHEN SQLSTATE '55000' THEN NULL;
  END;
  UPDATE offer_versions SET status='published',published_at=now(),published_by=m WHERE id=v;
  BEGIN
    UPDATE offer_versions SET title='Přepsáno' WHERE id=v;
    RAISE EXCEPTION 'Published version UPDATE unexpectedly succeeded';
  EXCEPTION WHEN SQLSTATE '55000' THEN NULL;
  END;
  BEGIN
    DELETE FROM offer_items WHERE id=i;
    RAISE EXCEPTION 'Published item DELETE unexpectedly succeeded';
  EXCEPTION WHEN SQLSTATE '55000' THEN NULL;
  END;
  BEGIN
    INSERT INTO offer_versions(id,company_id,offer_id,version_number,title,issued_on,customer_snapshot,company_snapshot,created_by)
    VALUES('00000000-0000-0000-0000-000000000804',c,o,2,'Druhý koncept',CURRENT_DATE,'{}','{}',m);
    INSERT INTO offer_versions(id,company_id,offer_id,version_number,title,issued_on,customer_snapshot,company_snapshot,created_by)
    VALUES('00000000-0000-0000-0000-000000000805',c,o,3,'Třetí koncept',CURRENT_DATE,'{}','{}',m);
    RAISE EXCEPTION 'Second draft unexpectedly succeeded';
  EXCEPTION WHEN unique_violation THEN NULL;
  END;
END $$;
ROLLBACK;
