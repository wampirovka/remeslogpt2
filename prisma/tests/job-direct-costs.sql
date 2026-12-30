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
