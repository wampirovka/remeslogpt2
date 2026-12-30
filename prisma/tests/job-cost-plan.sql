-- Job cost plans: tenant-safe draft editing, immutable publication and audit-friendly versioning.
BEGIN;
DO $cost_plan$
DECLARE
  company uuid := '00000000-0000-0000-0000-000000000001';
  owner_membership uuid := '00000000-0000-0000-0000-000000000040';
  job uuid := '00000000-0000-0000-0000-000000000050';
  plan uuid := '00000000-0000-0000-0000-000000000994';
  version_id uuid := '00000000-0000-0000-0000-000000000995';
  item uuid := '00000000-0000-0000-0000-000000000996';
BEGIN
  INSERT INTO job_cost_plans(id,company_id,job_id,created_by)
  VALUES(plan,company,job,owner_membership);
  INSERT INTO job_cost_plan_versions(id,company_id,plan_id,version_number,created_by)
  VALUES(version_id,company,plan,1,owner_membership);
  INSERT INTO job_cost_plan_items(id,company_id,version_id,category,description,quantity,unit,unit_cost_czk)
  VALUES(item,company,version_id,'material','Sádrokartonová deska',10,'ks',250);

  UPDATE job_cost_plan_versions
  SET status='published',reason='Schválený interní rozpočet',
      published_by=owner_membership,published_at=now()
  WHERE company_id=company AND id=version_id;

  BEGIN
    UPDATE job_cost_plan_items SET unit_cost_czk=1
    WHERE company_id=company AND id=item;
    RAISE EXCEPTION 'Published plan item unexpectedly changed';
  EXCEPTION WHEN SQLSTATE '55000' THEN NULL;
  END;

  BEGIN
    UPDATE job_cost_plan_versions SET title='Přepsáno'
    WHERE company_id=company AND id=version_id;
    RAISE EXCEPTION 'Published plan version unexpectedly changed';
  EXCEPTION WHEN SQLSTATE '55000' THEN NULL;
  END;

  INSERT INTO job_cost_plan_versions(id,company_id,plan_id,version_number,created_by)
  VALUES('00000000-0000-0000-0000-000000000997',company,plan,2,owner_membership);

  BEGIN
    INSERT INTO job_cost_plan_versions(id,company_id,plan_id,version_number,created_by)
    VALUES('00000000-0000-0000-0000-000000000998',company,plan,3,owner_membership);
    RAISE EXCEPTION 'Second draft version unexpectedly created';
  EXCEPTION WHEN unique_violation THEN NULL;
  END;

  BEGIN
    UPDATE job_cost_plan_items
    SET version_id='00000000-0000-0000-0000-000000000997'
    WHERE company_id=company AND id=item;
    RAISE EXCEPTION 'Published plan item unexpectedly moved to a draft';
  EXCEPTION WHEN SQLSTATE '55000' THEN NULL;
  END;
END
$cost_plan$;
ROLLBACK;
