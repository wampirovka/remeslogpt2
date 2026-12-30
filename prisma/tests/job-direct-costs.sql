-- Actual direct job costs: immutable details, explicit voiding and tenant-scoped ownership.
BEGIN;
DO $direct_cost_test$
DECLARE
  company uuid := '00000000-0000-0000-0000-000000000001';
  owner_membership uuid := '00000000-0000-0000-0000-000000000040';
  job uuid := '00000000-0000-0000-0000-000000000050';
  cost_id uuid := '00000000-0000-0000-0000-000000000988';
BEGIN
  INSERT INTO job_direct_costs(id,company_id,job_id,category,description,occurred_on,amount_czk,created_by)
  VALUES(cost_id,company,job,'subcontract','Elektroinstalační práce','2027-01-05',12500,owner_membership);

  INSERT INTO purchase_documents(id,company_id,supplier_name,issued_on,total,created_by,currency)
  VALUES('00000000-0000-0000-0000-000000000981',company,'Test dodavatel','2027-01-05',5000,owner_membership,'CZK');
  INSERT INTO purchase_items(id,company_id,document_id,name,quantity,total)
  VALUES('00000000-0000-0000-0000-000000000982',company,'00000000-0000-0000-0000-000000000981','Doprava materiálu',1,5000);
  INSERT INTO purchase_item_allocations(id,company_id,item_id,job_id,quantity,amount)
  VALUES('00000000-0000-0000-0000-000000000983',company,'00000000-0000-0000-0000-000000000982',job,1,5000);
  INSERT INTO job_direct_costs(id,company_id,job_id,category,description,occurred_on,amount_czk,
    supplier_name,source_type,source_allocation_id,created_by)
  VALUES('00000000-0000-0000-0000-000000000984',company,job,'transport','Doprava materiálu',
    '2027-01-05',5000,'Test dodavatel','purchase_allocation',
    '00000000-0000-0000-0000-000000000983',owner_membership);

  BEGIN
    INSERT INTO job_direct_costs(id,company_id,job_id,category,description,occurred_on,amount_czk,
      source_type,source_allocation_id,created_by)
    VALUES('00000000-0000-0000-0000-000000000985',company,job,'transport','Duplicitní doprava',
      '2027-01-05',5000,'purchase_allocation',
      '00000000-0000-0000-0000-000000000983',owner_membership);
    RAISE EXCEPTION 'Purchase allocation unexpectedly imported twice';
  EXCEPTION WHEN unique_violation THEN NULL;
  END;

  BEGIN
    UPDATE job_direct_costs SET amount_czk=1 WHERE company_id=company AND id=cost_id;
    RAISE EXCEPTION 'Direct cost details unexpectedly changed';
  EXCEPTION WHEN SQLSTATE '55000' THEN NULL;
  END;

  BEGIN
    UPDATE job_direct_costs
    SET voided_at=now(),voided_by=owner_membership,void_reason=NULL
    WHERE company_id=company AND id=cost_id;
    RAISE EXCEPTION 'Direct cost voiding without a reason unexpectedly succeeded';
  EXCEPTION WHEN SQLSTATE '55000' THEN NULL;
  END;

  UPDATE job_direct_costs
  SET voided_at=now(),voided_by=owner_membership,void_reason='Duplicitně zadaný náklad'
  WHERE company_id=company AND id=cost_id;

  BEGIN
    UPDATE job_direct_costs
    SET voided_at=now(),voided_by=owner_membership,void_reason='Druhý pokus'
    WHERE company_id=company AND id=cost_id;
    RAISE EXCEPTION 'Voided direct cost unexpectedly voided twice';
  EXCEPTION WHEN SQLSTATE '55000' THEN NULL;
  END;

  BEGIN
    DELETE FROM job_direct_costs WHERE company_id=company AND id=cost_id;
    RAISE EXCEPTION 'Direct cost unexpectedly deleted';
  EXCEPTION WHEN SQLSTATE '55000' THEN NULL;
  END;
END
$direct_cost_test$;
ROLLBACK;
